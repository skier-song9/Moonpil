// 확인 스크립트들이 같이 쓰는 도구.
import puppeteer from "puppeteer-core";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const BASE = process.env.MOONPIL_URL || "http://127.0.0.1:8788";
const CHROME =
  process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// 화면은 요소가 바뀐 뒤 4초 동안 손을 멈추면 영역 이미지를 서버에 올린다 (src/regions.ts의 SNAPSHOT_QUIET_MS).
// 미리 올려 둔 영역을 서버에서 바로 읽는 확인은 이만큼 기다린다.
export const REGION_UPLOAD_WAIT_MS = 6000;

/** 통과와 실패를 찍고, 끝에 실패가 있으면 종료 코드 1로 끝낸다. */
export function checker() {
  const failures = [];
  return {
    check(name, ok, detail = "") {
      console.log(`${ok ? "통과" : "실패"}  ${name}${detail ? `  (${detail})` : ""}`);
      if (!ok) failures.push(name);
    },
    finish() {
      if (failures.length > 0) {
        console.log(`\n실패 ${failures.length}건`);
        process.exit(1);
      }
      console.log("\n모두 통과");
      // 열린 연결이 남아 있어도 여기서 끝낸다.
      process.exit(0);
    },
  };
}

/**
 * 설치된 Chrome을 화면 없이 띄운다. 평소 쓰는 프로필은 건드리지 않는다.
 * 새 프로필에서는 보드를 열 때마다 시작 가이드가 뜬다. 가이드를 보는 확인(browser-guide)만 `guide: true`로 켜 두고,
 * 나머지는 "다시는 보지 않기"를 누른 기기처럼 꺼 둔다.
 */
export async function withBrowser(run, { guide = false } = {}) {
  const profile = mkdtempSync(join(tmpdir(), "moonpil-check-"));
  const browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: true,
    userDataDir: profile,
    args: ["--no-first-run", "--no-default-browser-check", "--window-size=1280,800"],
    defaultViewport: { width: 1280, height: 800 },
  });
  try {
    const page = await browser.newPage();
    if (!guide) {
      await page.evaluateOnNewDocument(() => {
        try {
          localStorage.setItem("moonpil.guide", "off");
        } catch {
          // 저장소가 없는 문서(about:blank)에서는 할 일이 없다.
        }
      });
    }
    const pageErrors = [];
    page.on("pageerror", (error) => pageErrors.push(String(error)));
    page.on("console", (message) => {
      if (message.type() === "error") pageErrors.push(message.text());
    });
    await run(page, pageErrors);
  } finally {
    await browser.close();
    rmSync(profile, { recursive: true, force: true });
  }
}

/** 첫 화면에서 보드를 만들고, 서버와 연결될 때까지 기다린다. 보드 코드를 돌려준다. */
export async function openNewBoard(page) {
  await page.goto(BASE, { waitUntil: "networkidle0" });
  await page.click("button.primary");
  await page.waitForFunction(() => location.pathname.startsWith("/b/"), { timeout: 15000 });
  await waitForBoard(page);
  return new URL(page.url()).pathname.split("/")[2];
}

export async function waitForBoard(page) {
  await page.waitForSelector(".excalidraw canvas.interactive", { timeout: 30000 });
  await page.waitForSelector(".sync-connected", { timeout: 15000 });
}

/** 도구 단축키를 누르고 (x1, y1)에서 (x2, y2)까지 끈다. 단축키는 캔버스에 초점이 있어야 먹는다. */
export async function drag(page, key, x1, y1, x2, y2) {
  await page.keyboard.press(key);
  await page.mouse.move(x1, y1);
  await page.mouse.down();
  await page.mouse.move(x2, y2, { steps: 8 });
  await page.mouse.up();
}

/** 서버가 가진 보드의 요소를 웹소켓으로 받아 온다. */
export function serverElements(code) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${BASE.replace(/^http/, "ws")}/api/boards/${code}/ws`);
    const elements = [];
    ws.onerror = () => reject(new Error("웹소켓 연결 실패"));
    ws.onmessage = (event) => {
      const message = JSON.parse(event.data);
      if (message.type === "elements") elements.push(...message.elements);
      if (message.type === "ready") {
        ws.close();
        resolve(elements);
      }
    };
  });
}

/** 메뉴의 "열기"를 눌러 파일을 고른다. */
export async function openViaMenu(page, path) {
  await page.click(".main-menu-trigger");
  const [chooser] = await Promise.all([
    page.waitForFileChooser({ timeout: 10000 }),
    page.evaluate(() => {
      const items = [...document.querySelectorAll(".dropdown-menu-item")];
      const open = items.find((item) => ["열기", "Open"].includes(item.textContent.trim()));
      open.click();
    }),
  ]);
  await chooser.accept([path]);
}

/** 다른 화면이 보낸 것처럼 요소를 서버에 보내고 연결을 닫는다. */
export function sendElements(code, elements) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${BASE.replace(/^http/, "ws")}/api/boards/${code}/ws`);
    ws.onerror = () => reject(new Error("웹소켓 연결 실패"));
    ws.onmessage = (event) => {
      if (typeof event.data === "string" && event.data.includes('"type":"ready"')) {
        ws.send(JSON.stringify({ type: "elements", elements }));
        setTimeout(() => {
          ws.close();
          resolve();
        }, 500);
      }
    };
  });
}

export async function getJson(path) {
  const response = await fetch(`${BASE}${path}`);
  return { status: response.status, body: await response.json() };
}

/**
 * 의도했거나 우리 코드가 아닌 콘솔 오류를 뺀다.
 * - unload: Excalidraw가 거는 unload 리스너를 Chrome이 막으면서 남기는 경고다. 동작에는 영향이 없다.
 */
export function unexpectedErrors(pageErrors, alsoIgnore = []) {
  const ignore = ["unload is not allowed", ...alsoIgnore];
  return pageErrors.filter((text) => !ignore.some((part) => text.includes(part)));
}

// ---- MCP ---------------------------------------------------------------------

let rpcId = 0;

/** 에이전트가 하듯이 /mcp에 JSON-RPC 요청을 보낸다. */
export async function mcp(method, params) {
  const response = await fetch(`${BASE}/mcp`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method, params }),
  });
  const body = await response.json();
  if (body.error) throw new Error(`MCP 오류: ${JSON.stringify(body.error)}`);
  return body.result;
}

/** 도구를 부르고, 글과 이미지를 나눠 돌려준다. */
export async function callTool(name, args) {
  const result = await mcp("tools/call", { name, arguments: args });
  return {
    isError: result.isError === true,
    text: result.content.filter((part) => part.type === "text").map((part) => part.text).join("\n"),
    images: result.content.filter((part) => part.type === "image"),
  };
}
