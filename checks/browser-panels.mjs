// 위쪽 패널 확인: "에이전트 연결", "# 영역", 저장 상태 패널이 그 밖을 누르면 닫히는가.
// 패널 안을 누를 때는 닫히지 않아야 하고, 다른 버튼을 누르면 그 패널로 바뀌어야 한다.
//
// 먼저 서버를 켠다:  npm run dev
// 실행:              node checks/browser-panels.mjs
import { checker, openNewBoard, sleep, unexpectedErrors, withBrowser } from "./lib.mjs";

const { check, finish } = checker();

await withBrowser(async (page, pageErrors) => {
  await openNewBoard(page);
  const shown = (name) => page.$(`.${name}-panel`).then((panel) => panel !== null);
  // 패널이 닫히기를 잠깐 기다린다.
  const settle = () => sleep(200);

  await page.click(".connect-menu .top-button");
  await page.waitForSelector(".connect-panel .copy-line button", { timeout: 10000 });
  check("버튼을 누르면 연결 패널이 열린다", await shown("connect"));

  // 패널 안: 글자와 복사 버튼.
  await page.click(".connect-panel h2");
  await page.click(".connect-panel .copy-line button");
  await settle();
  check("패널 안을 눌러도 닫히지 않는다", await shown("connect"));

  // 캔버스의 빈 곳.
  await page.mouse.click(640, 560);
  await settle();
  check("캔버스를 누르면 연결 패널이 닫힌다", !(await shown("connect")));

  // 캔버스가 아닌 곳: 왼쪽 위의 메뉴 버튼.
  await page.click(".connect-menu .top-button");
  await page.waitForSelector(".connect-panel");
  await page.click(".main-menu-trigger");
  await settle();
  check("다른 버튼을 눌러도 연결 패널이 닫힌다", !(await shown("connect")));
  check("그 버튼은 제 할 일을 한다 (메뉴가 열린다)", (await page.$(".dropdown-menu")) !== null);
  await page.keyboard.press("Escape");

  // 다른 패널의 버튼을 누르면 그 패널로 바뀐다.
  await page.click(".connect-menu .top-button");
  await page.waitForSelector(".connect-panel");
  await page.click(".region-menu .top-button");
  await settle();
  check("영역 버튼을 누르면 영역 패널로 바뀐다", (await shown("region")) && !(await shown("connect")));
  await page.mouse.click(640, 560);
  await settle();
  check("캔버스를 누르면 영역 패널이 닫힌다", !(await shown("region")));

  await page.click(".sync-badge");
  await page.waitForSelector(".status-panel");
  await page.mouse.click(640, 560);
  await settle();
  check("캔버스를 누르면 저장 상태 패널이 닫힌다", !(await shown("status")));

  // 버튼을 다시 눌러 닫는 것도 그대로 된다.
  await page.click(".connect-menu .top-button");
  await page.waitForSelector(".connect-panel");
  await page.click(".connect-menu .top-button");
  await settle();
  check("버튼을 다시 눌러도 닫힌다", !(await shown("connect")));

  // 손가락과 펜은 마우스 이벤트 없이 pointerdown만 보낼 수 있다.
  // 캔버스에 가짜 이벤트를 보내면 Excalidraw가 없는 포인터를 붙잡으려다 오류를 내므로, 보드를 감싼 요소에 보낸다.
  await page.click(".connect-menu .top-button");
  await page.waitForSelector(".connect-panel");
  await page.evaluate(() => {
    document.querySelector(".board").dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "pen" }));
  });
  await settle();
  check("마우스 이벤트 없이 pointerdown만 와도 닫힌다 (펜, 손가락)", !(await shown("connect")));

  const errors = unexpectedErrors(pageErrors);
  check("콘솔 오류가 없다", errors.length === 0, errors.join(" / "));
});

finish();
