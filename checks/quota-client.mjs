// 무료 한도를 다 썼을 때 화면이 베타 안내를 띄우는가 (Worker 요청 한도).
//
// Worker 요청 한도(하루 10만 건)를 다 쓰면 서버 코드가 돌지 않고, Cloudflare가 /api 요청에 429를 돌려준다.
// 본문은 우리 JSON이 아니다. 이 확인은 브라우저에서 그 응답을 흉내 낸다. 서버가 직접 돌려주는
// 429(너무 잦은 요청, {error:"rate_limited"})에는 안내를 띄우지 않아야 한다.
//
// 먼저 서버를 켠다:  npm run dev
// 실행:              node checks/quota-client.mjs

import { BASE, checker, openNewBoard, sleep, unexpectedErrors, waitForBoard, withBrowser } from "./lib.mjs";

const { check, finish } = checker();
const CLOUDFLARE_429 = { status: 429, contentType: "text/plain", body: "error code: 1027" };
const OUR_429 = { status: 429, contentType: "application/json", body: JSON.stringify({ error: "rate_limited" }) };
const isBeta = (text) => /베타|beta/i.test(text ?? "");
// 안내 뒤에 붙는 것: 다시 채워지는 시각과, 저장소로 가는 링크 둘(소식 받기, 내 컴퓨터에서 돌리기). 새 탭으로 연다.
const nextSteps = (element) =>
  element?.evaluate((node) => {
    const links = [...node.querySelectorAll(".quota-next a")];
    return (
      /\d{1,2}:\d{2}/.test(node.querySelector(".quota-next")?.textContent ?? "") &&
      links.length === 2 &&
      links.every((link) => link.href.startsWith("https://github.com/skier-song9/Moonpil") && link.target === "_blank") &&
      /개발|development/i.test(decodeURIComponent(links[1].href))
    );
  }) ?? false;

await withBrowser(async (page, pageErrors) => {
  // 흉내 낼 응답. null이면 서버로 그대로 보낸다.
  let fake = null;
  await page.setRequestInterception(true);
  page.on("request", (request) => {
    const answer = fake?.(request);
    if (answer) void request.respond(answer);
    else void request.continue();
  });
  // 흉내 내는 동안에는 웹소켓도 이어지지 않는다.
  await page.evaluateOnNewDocument(() => {
    const Original = window.WebSocket;
    window.__moonpilSockets = [];
    window.WebSocket = class extends Original {
      constructor(url, ...rest) {
        super(window.__moonpilBlockSockets ? "ws://127.0.0.1:9/" : url, ...rest);
        window.__moonpilSockets.push(this);
      }
    };
  });
  const isCreate = (request) => request.method() === "POST" && new URL(request.url()).pathname === "/api/boards";

  // 1. 첫 화면에서 보드를 만들 때.
  fake = (request) => (isCreate(request) ? CLOUDFLARE_429 : null);
  await page.goto(BASE, { waitUntil: "networkidle0" });
  await page.click("button.primary");
  const landing = await page.waitForSelector(".quota-message", { timeout: 5000 }).catch(() => null);
  check("한도를 다 썼으면 보드를 만들 때 베타 안내가 뜬다", isBeta(await landing?.evaluate((element) => element.textContent)));
  check("첫 화면의 안내에 다시 채워지는 시각과 저장소 링크 둘이 있다", await nextSteps(landing));

  fake = (request) => (isCreate(request) ? OUR_429 : null);
  await page.goto(BASE, { waitUntil: "networkidle0" });
  await page.click("button.primary");
  await page.waitForSelector(".error", { timeout: 5000 }).catch(() => null);
  check("너무 잦은 요청(서버의 429)에는 베타 안내를 띄우지 않는다", (await page.$(".error")) !== null && (await page.$(".quota-message")) === null);

  // 2. 보드 주소를 열 때.
  fake = null;
  const code = await openNewBoard(page);
  fake = (request) => (new URL(request.url()).pathname.startsWith("/api/") ? CLOUDFLARE_429 : null);
  await page.reload({ waitUntil: "domcontentloaded" });
  const notice = await page.waitForSelector(".quota-message", { timeout: 5000 }).catch(() => null);
  check("한도를 다 썼으면 보드를 열 때 베타 안내가 뜬다 (만료된 보드라고 하지 않는다)", isBeta(await notice?.evaluate((element) => element.textContent)));
  check("보드를 열 때의 안내에도 시각과 링크 둘이 있다", await nextSteps(notice));

  // 3. 보드를 쓰는 중에 한도가 다 찼을 때: 연결이 끊기고, 다시 이으려 하면 429가 온다.
  fake = null;
  await page.goto(`${BASE}/b/${code}`, { waitUntil: "domcontentloaded" });
  await waitForBoard(page);
  fake = (request) => (new URL(request.url()).pathname.startsWith("/api/") ? CLOUDFLARE_429 : null);
  await page.evaluate(() => {
    window.__moonpilBlockSockets = true;
    window.__moonpilSockets.at(-1).close();
  });
  const banner = await page.waitForSelector(".quota-banner", { timeout: 15000 }).catch(() => null);
  check("쓰는 중에 한도가 다 차면 보드 위에 베타 안내가 뜨고 화면은 그대로다", isBeta(await banner?.evaluate((element) => element.textContent)) && (await page.$(".excalidraw canvas.interactive")) !== null);
  check("보드 위의 안내에도 시각과 링크 둘이 있다", await nextSteps(banner));
  await sleep(500);
  // 흉내 낸 429와 막은 웹소켓 때문에 브라우저가 남기는 네트워크 오류는 뺀다.
  const errors = unexpectedErrors(pageErrors, ["429", "ERR_CONNECTION_REFUSED", "WebSocket"]);
  check("브라우저 콘솔에 오류가 없다", errors.length === 0, errors.join(" | "));
});

finish();
