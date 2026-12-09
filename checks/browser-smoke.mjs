// 1단계 확인: 실제 브라우저에서 보드에 그린 것이 서버에 남고, 새로고침해도 그대로인가.
//
// 먼저 서버를 켠다:  npm run dev
// 실행:              node checks/browser-smoke.mjs [스크린샷을 둘 폴더]
//
// 설치된 Chrome을 화면 없이 띄워서 쓴다. 평소 쓰는 프로필은 건드리지 않는다.

import puppeteer from "puppeteer-core";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const BASE = process.env.PILGI_URL || "http://127.0.0.1:8788";
const CHROME =
  process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const shotDir = process.argv[2];

const failures = [];
function check(name, ok, detail = "") {
  console.log(`${ok ? "통과" : "실패"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (!ok) failures.push(name);
}

/** 서버가 가진 보드의 요소를 웹소켓으로 받아 온다. */
function serverElements(code) {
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

const profile = mkdtempSync(join(tmpdir(), "pilgi-smoke-"));
const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  userDataDir: profile,
  args: ["--no-first-run", "--no-default-browser-check", "--window-size=1280,800"],
  defaultViewport: { width: 1280, height: 800 },
});

try {
  const page = await browser.newPage();
  const pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(String(error)));
  page.on("console", (message) => {
    if (message.type() === "error") pageErrors.push(message.text());
  });

  // 첫 화면에서 보드를 만든다.
  await page.goto(BASE, { waitUntil: "networkidle0" });
  await page.click("button.primary");
  await page.waitForFunction(() => location.pathname.startsWith("/b/"), { timeout: 15000 });
  const code = new URL(page.url()).pathname.split("/")[2];
  check("새 보드가 만들어지고 보드 주소로 이동한다", /^[a-z0-9]{24}$/.test(code), code);

  await page.waitForSelector(".excalidraw canvas.interactive", { timeout: 30000 });
  await page.waitForSelector(".sync-connected", { timeout: 15000 });
  check("보드가 서버와 연결된다", true);

  // 사각형 하나와 펜 획 하나를 그린다. 단축키는 캔버스에 초점이 있어야 먹는다.
  await page.mouse.click(900, 600);
  await page.keyboard.press("r");
  await page.mouse.move(300, 250);
  await page.mouse.down();
  await page.mouse.move(520, 400, { steps: 8 });
  await page.mouse.up();

  await page.keyboard.press("p");
  await page.mouse.move(600, 300);
  await page.mouse.down();
  for (let i = 1; i <= 30; i++) {
    await page.mouse.move(600 + i * 8, 300 + Math.sin(i / 3) * 60);
  }
  await page.mouse.up();
  await page.keyboard.press("Escape");

  await new Promise((resolve) => setTimeout(resolve, 1500));
  if (shotDir) await page.screenshot({ path: join(shotDir, "smoke-1-drawn.png") });

  const saved = (await serverElements(code)).filter((element) => !element.isDeleted);
  const types = saved.map((element) => element.type).sort().join(",");
  check("그린 내용이 서버에 남는다", types === "freedraw,rectangle", types || "없음");

  // 새로고침하면 서버에 있던 것이 다시 화면에 나온다.
  // 보드 화면은 웹소켓이 열려 있어 "네트워크가 조용해질 때"를 기다리면 끝나지 않는다.
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForSelector(".excalidraw canvas.interactive", { timeout: 30000 });
  await page.waitForSelector(".sync-connected", { timeout: 15000 });
  await new Promise((resolve) => setTimeout(resolve, 1000));
  if (shotDir) await page.screenshot({ path: join(shotDir, "smoke-2-reloaded.png") });

  // 화면에 실제로 들어왔는지: 전체 선택 후 지우면 서버의 요소가 모두 삭제 표시가 된다.
  await page.mouse.click(900, 600);
  await page.keyboard.down("Meta");
  await page.keyboard.press("a");
  await page.keyboard.up("Meta");
  await page.keyboard.press("Backspace");
  await new Promise((resolve) => setTimeout(resolve, 1500));
  const afterDelete = await serverElements(code);
  const alive = afterDelete.filter((element) => !element.isDeleted).length;
  check(
    "새로고침 뒤에도 요소가 화면에 있다 (전체 선택해 지우면 서버에서도 지워진다)",
    afterDelete.length === 2 && alive === 0,
    `서버 요소 ${afterDelete.length}개 중 남은 것 ${alive}개`,
  );

  // 없는 보드 주소.
  await page.goto(`${BASE}/b/aaaaaaaaaaaaaaaaaaaaaaaa`, { waitUntil: "domcontentloaded" });
  const notice = await page.waitForSelector(".notice .button", { timeout: 15000 }).catch(() => null);
  check("없는 보드는 안내문을 보여 준다", notice !== null);

  // 의도했거나 우리 코드가 아닌 오류는 뺀다.
  // - 404: 없는 보드 주소를 일부러 열었다.
  // - unload: Excalidraw가 거는 unload 리스너를 Chrome이 막으면서 남기는 경고다. 동작에는 영향이 없다.
  const unexpected = pageErrors.filter(
    (text) => !text.includes("404") && !text.includes("unload is not allowed"),
  );
  check("브라우저 콘솔에 오류가 없다", unexpected.length === 0, unexpected.slice(0, 3).join(" | "));
} finally {
  await browser.close();
  rmSync(profile, { recursive: true, force: true });
}

if (failures.length > 0) {
  console.log(`\n실패 ${failures.length}건`);
  process.exit(1);
}
console.log("\n모두 통과");
