// 지운 것이 다른 화면에서도 지워지고, 되돌리면 원래대로 돌아오는가.
//
// 서버는 지운 요소를 내용 없이 줄여 저장하고 그대로 내려보낸다(F16). 화면이 그 줄인 요소를 그대로 쓰면
// 두 가지가 틀어진다. 점 하나만 남은 펜 획은 Excalidraw가 버려서 다른 화면에서 지워지지 않고,
// 글상자는 다시 연결한 뒤 되돌리면 빈 글상자로 살아난다.
//
// 먼저 서버를 켠다:  npm run dev
// 실행:              node checks/browser-erase-undo.mjs

import { BASE, checker, openNewBoard, serverElements, sleep, unexpectedErrors, waitForBoard, withBrowser } from "./lib.mjs";

const { check, finish } = checker();

const selectAll = async (page) => {
  await page.keyboard.press("v");
  await page.keyboard.down("Meta");
  await page.keyboard.press("a");
  await page.keyboard.up("Meta");
};

await withBrowser(async (page, pageErrors) => {
  // 화면이 연 웹소켓을 붙잡아 두었다가 끊는다 (기기가 잠들었다 깨는 것처럼).
  await page.evaluateOnNewDocument(() => {
    const Original = window.WebSocket;
    window.__moonpilSockets = [];
    window.WebSocket = class extends Original {
      constructor(...args) {
        super(...args);
        window.__moonpilSockets.push(this);
      }
    };
  });
  const code = await openNewBoard(page);

  // 펜 획 하나와 글상자 하나.
  await page.mouse.click(900, 600);
  await page.keyboard.press("p");
  await page.mouse.move(400, 300);
  await page.mouse.down();
  for (let i = 1; i <= 30; i++) await page.mouse.move(400 + i * 8, 300 + Math.sin(i / 3) * 60);
  await page.mouse.up();
  await page.keyboard.press("t");
  await page.mouse.click(450, 500);
  await page.keyboard.type("hello");
  await page.keyboard.press("Escape");
  await sleep(1500);
  let stored = await serverElements(code);
  const stroke = stored.find((element) => element.type === "freedraw");
  const text = stored.find((element) => element.type === "text");
  const pointCount = stroke?.points?.length ?? 0;
  check("펜 획과 글상자가 서버에 저장된다", pointCount > 10 && text?.text === "hello", `점 ${pointCount}개, 글 ${text?.text}`);

  // 같은 보드를 다른 화면에서 연다.
  const other = await page.browser().newPage();
  other.on("pageerror", (error) => pageErrors.push(`다른 화면: ${error}`));
  await other.goto(`${BASE}/b/${code}`, { waitUntil: "domcontentloaded" });
  await waitForBoard(other);
  await sleep(1000);

  // 이 화면에서 모두 지운다.
  await page.bringToFront();
  await selectAll(page);
  await page.keyboard.press("Backspace");
  await sleep(1500);
  stored = await serverElements(code);
  const erasedStroke = stored.find((element) => element.id === stroke?.id);
  check("지운 획은 서버에 작게 남는다", erasedStroke?.isDeleted === true && (erasedStroke.points?.length ?? 0) <= 1);

  // 다른 화면에서도 지워졌다면, 거기서 모두 골라 옮겨도 지운 것이 되살아나지 않는다.
  await other.bringToFront();
  await other.mouse.click(900, 600);
  await selectAll(other);
  await other.keyboard.press("ArrowRight");
  await sleep(1500);
  stored = await serverElements(code);
  check(
    "다른 화면에서도 지워져서, 거기서 옮겨도 되살아나지 않는다",
    stored.filter((element) => !element.isDeleted).length === 0,
    `지워지지 않은 요소 ${stored.filter((element) => !element.isDeleted).length}개`,
  );
  await other.close();

  // 연결을 끊었다가 다시 붙은 뒤 되돌린다.
  await page.bringToFront();
  const before = await page.evaluate(() => window.__moonpilSockets.length);
  await page.evaluate(() => window.__moonpilSockets.at(-1).close());
  await page.waitForFunction((count) => window.__moonpilSockets.length > count, { timeout: 15000 }, before);
  await waitForBoard(page);
  await sleep(1500);
  await page.mouse.click(900, 600);
  await page.keyboard.down("Meta");
  await page.keyboard.press("z");
  await page.keyboard.up("Meta");
  await sleep(1500);
  stored = await serverElements(code);
  const restoredStroke = stored.find((element) => element.id === stroke?.id);
  const restoredText = stored.find((element) => element.id === text?.id);
  check(
    "다시 연결된 뒤 되돌리면 획과 글이 원래대로 돌아온다",
    restoredStroke?.isDeleted === false && restoredStroke.points?.length === pointCount && restoredText?.isDeleted === false && restoredText.text === "hello",
    `획 점 ${restoredStroke?.points?.length}개(지움 ${restoredStroke?.isDeleted}), 글 "${restoredText?.text}"(지움 ${restoredText?.isDeleted})`,
  );
  check("브라우저 콘솔에 오류가 없다", unexpectedErrors(pageErrors).length === 0, unexpectedErrors(pageErrors).join(" | "));
});

finish();
