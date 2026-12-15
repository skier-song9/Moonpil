// 시작 가이드 확인: 보드를 처음 열면 가이드가 뜨고, 짚은 버튼이나 "다음"을 누르면 차례로 넘어가는가.
// "다시는 보지 않기"를 누른 브라우저에서는 다시 뜨지 않는가. 가이드가 화면을 막거나 패널을 가리지 않는가.
//
// 먼저 서버를 켠다:  npm run dev
// 실행:              node checks/browser-guide.mjs
// 화면을 남기려면:    MOONPIL_SHOTS=<폴더> node checks/browser-guide.mjs
import { join } from "node:path";
import { checker, openNewBoard, sleep, unexpectedErrors, waitForBoard, withBrowser } from "./lib.mjs";

const { check, finish } = checker();
const shotDir = process.env.MOONPIL_SHOTS;
const shot = async (page, name) => {
  if (shotDir) await page.screenshot({ path: join(shotDir, `guide-${name}.png`) });
};

/** 가이드가 지금 보여 주는 것. 자리는 화면 기준이다. */
const guide = (page) =>
  page.evaluate(() => {
    const box = (element) => {
      if (!element) return null;
      const rect = element.getBoundingClientRect();
      return { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom };
    };
    const bubble = document.querySelector(".guide-bubble");
    return {
      shown: bubble !== null,
      count: document.querySelector(".guide-count")?.textContent ?? "",
      text: document.querySelector(".guide-text")?.lastChild?.textContent ?? "",
      next: document.querySelector(".guide-next")?.textContent ?? "",
      notes: [...document.querySelectorAll(".guide-note")].map((note) => note.textContent),
      noteBoxes: [...document.querySelectorAll(".guide-note")].map(box),
      menu: box(document.querySelector('[data-testid="dropdown-menu"]')),
      bubble: box(bubble),
      ring: box(document.querySelector(".guide-ring:not(.guide-ring-note)")),
      panel: box(document.querySelector(".menu .panel")),
      width: innerWidth,
      height: innerHeight,
    };
  });
const box = (page, selector) =>
  page.$eval(selector, (element) => {
    const rect = element.getBoundingClientRect();
    return { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom };
  });
/** 테두리가 버튼을 감싸는가. 화면 밖으로 나간 버튼은 화면 안의 부분만 본다. */
const around = (ring, target, width) =>
  ring !== null &&
  ring.left <= Math.max(target.left, 2) &&
  ring.top <= target.top &&
  ring.right >= Math.min(target.right, width - 2) &&
  ring.bottom >= target.bottom;
const apart = (a, b) => a === null || b === null || a.right <= b.left || a.left >= b.right || a.bottom <= b.top || a.top >= b.bottom;
const inside = (state) =>
  state.bubble !== null && state.bubble.left >= 0 && state.bubble.top >= 0 && state.bubble.right <= state.width && state.bubble.bottom <= state.height;
const settle = () => sleep(350);

await withBrowser(
  async (page, pageErrors) => {
    // Excalidraw는 라이브러리를 이 브라우저에 저장하는 동안 화면을 떠나려 하면 브라우저가 나갈지 묻게 한다.
    // 보드를 열면 기본 도형 묶음을 저장하는데, 이 확인은 새로고침을 빨리 여러 번 하므로 묻는 창을 받아 넘긴다.
    page.on("dialog", (dialog) => void dialog.accept());
    await page.evaluateOnNewDocument(() => localStorage.setItem("moonpil.lang", "ko"));
    const code = await openNewBoard(page);
    await page.waitForSelector(".guide-bubble", { timeout: 10000 });
    await settle();

    // ---- 1/3: 도구 ----
    let state = await guide(page);
    await shot(page, "1-tools");
    check("처음 연 보드에 가이드가 뜬다", state.shown && state.count === "1/3", `${state.count} ${state.text}`);
    check("1/3은 도구를 짚는다", state.text === "도구를 사용해 원하는 작업을 시작하세요" && around(state.ring, await box(page, ".App-toolbar"), state.width));
    check(
      "\"각종 설정\"과 \"명령어, 도움말 모음\" 이름표가 함께 뜬다",
      state.notes.join("|") === "각종 설정|명령어, 도움말 모음",
      state.notes.join("|"),
    );

    // 가이드가 떠 있어도 그릴 수 있다. 테두리 안의 도구를 누르면 그 도구가 골라지고 다음으로 넘어간다.
    await page.click('[data-testid="toolbar-rectangle"]');
    await settle();
    state = await guide(page);
    const tool = await page.$eval('[data-testid="toolbar-rectangle"]', (input) => input.checked);
    check("짚은 도구를 누르면 도구가 골라지고 2/3으로 넘어간다", tool && state.count === "2/3", `도구 ${tool}, ${state.count}`);
    check(
      "2/3은 \"에이전트 연결\"을 짚는다",
      state.text === "코드를 에이전트에게 보내 보드와 연결하세요" && around(state.ring, await box(page, ".connect-menu .top-button"), state.width),
    );
    await shot(page, "2-connect");

    // ---- 2/3 → 3/3: 버튼을 누르면 패널이 열리고, 설명 상자는 패널을 가리지 않는다 ----
    await page.click(".connect-menu .top-button");
    await page.waitForSelector(".connect-panel .pair-code", { timeout: 10000 });
    await settle();
    state = await guide(page);
    await shot(page, "3-regions-with-panel");
    check("\"에이전트 연결\"을 누르면 패널이 열리고 3/3으로 넘어간다", state.panel !== null && state.count === "3/3", state.count);
    check(
      "3/3은 \"# 영역\"을 짚는다",
      state.text === "영역을 지정하고 에이전트에게 '#영역 번호' 또는 '#이름'을 언급하면 에이전트가 참조해요." &&
        around(state.ring, await box(page, ".region-menu .top-button"), state.width),
      state.text,
    );
    check("설명 상자가 열린 패널을 가리지 않는다", apart(state.bubble, state.panel), JSON.stringify([state.bubble, state.panel]));
    check("마지막 단계의 버튼은 \"완료\"다", state.next === "완료", state.next);
    check("이름표는 마지막 단계까지 남아 있다", state.notes.length === 2, state.notes.join("|"));

    // ---- 3/3: "완료"를 눌러도 열어 둔 패널은 닫히지 않는다 ----
    await page.click(".guide-next");
    await settle();
    state = await guide(page);
    check("\"완료\"를 누르면 가이드와 이름표가 사라진다", !state.shown && state.notes.length === 0);
    check("가이드를 닫아도 열어 둔 연결 패널은 그대로다", state.panel !== null);
    await page.keyboard.press("Escape");
    await page.mouse.click(640, 600);

    // ---- "다시는 보지 않기"를 누르지 않았으면 다음에 다시 뜬다. "다음"만 눌러서 끝까지 간다 ----
    await page.reload({ waitUntil: "domcontentloaded" });
    await waitForBoard(page);
    await page.waitForSelector(".guide-bubble", { timeout: 10000 });
    await settle();
    check("끝까지 보기만 한 브라우저에서는 다음에 다시 뜬다", (await guide(page)).count === "1/3");
    await page.click(".guide-next");
    await settle();
    await page.click(".guide-next");
    await settle();
    state = await guide(page);
    check("\"다음\"을 누르면 버튼을 누르지 않아도 넘어간다", state.count === "3/3" && state.panel === null, state.count);
    await shot(page, "3-regions");

    // 이름표가 가리키는 버튼을 눌러도 이름표는 남아 있고, 펼쳐진 메뉴를 가리지 않는다.
    await page.click(".main-menu-trigger");
    await settle();
    state = await guide(page);
    await shot(page, "menu-open");
    check(
      "메뉴를 열어도 이름표는 남아 있고, 이름표와 설명 상자가 메뉴를 가리지 않는다",
      state.menu !== null && state.notes.length === 2 && state.noteBoxes.every((note) => apart(note, state.menu)) && apart(state.bubble, state.menu),
      JSON.stringify([state.notes, state.menu]),
    );
    await page.keyboard.press("Escape");
    await settle();

    // 짚은 "# 영역"을 누르면 영역 패널이 열리고 가이드가 끝난다.
    await page.click(".region-menu .top-button");
    await settle();
    state = await guide(page);
    check("3/3에서 \"# 영역\"을 누르면 영역 패널이 열리고 가이드가 끝난다", !state.shown && (await page.$(".region-panel")) !== null);
    await page.mouse.click(640, 600);

    // ---- 가이드가 떠 있어도 캔버스에 그릴 수 있다 ----
    await page.reload({ waitUntil: "domcontentloaded" });
    await waitForBoard(page);
    await page.waitForSelector(".guide-bubble", { timeout: 10000 });
    await page.keyboard.press("r");
    await page.mouse.move(500, 400);
    await page.mouse.down();
    await page.mouse.move(700, 520, { steps: 6 });
    await page.mouse.up();
    await sleep(1500);
    const drawn = await page.evaluate(
      (boardCode) =>
        new Promise((resolve) => {
          const socket = new WebSocket(`${location.origin.replace(/^http/, "ws")}/api/boards/${boardCode}/ws`);
          const types = [];
          socket.onmessage = (event) => {
            const message = JSON.parse(event.data);
            if (message.type === "elements") types.push(...message.elements.filter((element) => !element.isDeleted).map((element) => element.type));
            if (message.type === "ready") {
              socket.close();
              resolve(types.join());
            }
          };
        }),
      code,
    );
    check("가이드가 떠 있어도 캔버스에 그린 것이 저장된다", drawn === "rectangle", drawn || "없음");
    check("캔버스에 그리는 것으로는 가이드가 넘어가지 않는다", (await guide(page)).count === "1/3");

    // ---- 어두운 테마 ----
    await page.click(".main-menu-trigger");
    await page.click('[data-testid="toggle-dark-mode"]');
    await settle();
    await page.keyboard.press("Escape");
    await settle();
    const dark = await page.$eval(".guide-bubble", (element) => getComputedStyle(element).backgroundColor);
    await shot(page, "dark");
    check("어두운 테마에서는 설명 상자도 어둡다", dark !== "rgb(255, 255, 255)", dark);
    await page.click(".main-menu-trigger");
    await page.click('[data-testid="toggle-dark-mode"]');
    await page.keyboard.press("Escape");
    await settle();

    // ---- 좁은 화면: iPad를 세로로 든 크기와 전화기 크기 ----
    for (const [width, height, name] of [
      [820, 1180, "iPad 세로"],
      [390, 844, "전화기"],
    ]) {
      await page.setViewport({ width, height });
      await page.reload({ waitUntil: "domcontentloaded" });
      await waitForBoard(page);
      await page.waitForSelector(".guide-bubble", { timeout: 10000 });
      await settle();
      const seen = [];
      let fits = true;
      let total = 0;
      for (let turn = 0; turn < 3; turn += 1) {
        state = await guide(page);
        if (!state.shown) break;
        total = Number(state.count.split("/")[1]);
        seen.push(state.count);
        fits = fits && inside(state);
        if (turn === 1) await shot(page, `narrow-${width}`);
        await page.click(".guide-next");
        await settle();
      }
      check(`${name} 크기에서 설명 상자가 화면 안에 있다`, seen.length === total && fits, seen.join(" "));
      // 좁은 화면에서는 이름표가 버튼 아래(전화기에서는 위)에 붙는다. 그 자리에 메뉴가 펼쳐지면 닫힐 때까지 비킨다.
      await page.reload({ waitUntil: "domcontentloaded" });
      await waitForBoard(page);
      await page.waitForSelector(".guide-bubble", { timeout: 10000 });
      await settle();
      const before = (await guide(page)).notes;
      await page.click(".main-menu-trigger");
      await settle();
      state = await guide(page);
      await shot(page, `narrow-${width}-menu`);
      const clear = state.menu !== null && state.noteBoxes.every((note) => apart(note, state.menu)) && apart(state.bubble, state.menu);
      // 전화기 크기의 메뉴는 Esc나 캔버스를 눌러서는 닫히지 않으므로 메뉴 버튼을 다시 눌러 닫는다.
      await page.click(".main-menu-trigger");
      await settle();
      const after = (await guide(page)).notes;
      check(
        `${name} 크기에서 이름표와 설명 상자가 펼쳐진 메뉴를 가리지 않고, 메뉴를 닫으면 이름표가 돌아온다`,
        before.includes("각종 설정") && clear && after.join("|") === before.join("|"),
        `${before.join("|")} → ${state.notes.join("|")} → ${after.join("|")}`,
      );
      // 좁은 화면에서도 패널을 열면 설명 상자가 비킨다.
      await page.reload({ waitUntil: "domcontentloaded" });
      await waitForBoard(page);
      await page.waitForSelector(".guide-bubble", { timeout: 10000 });
      await page.click(".guide-next");
      await page.click(".connect-menu .top-button");
      await page.waitForSelector(".connect-panel .pair-code", { timeout: 10000 });
      await settle();
      state = await guide(page);
      await shot(page, `narrow-${width}-panel`);
      check(`${name} 크기에서 설명 상자가 열린 패널을 가리지 않는다`, state.shown && apart(state.bubble, state.panel) && inside(state), JSON.stringify([state.bubble, state.panel]));
      await page.mouse.click(width / 2, height - 200);
    }
    await page.setViewport({ width: 1280, height: 800 });

    // ---- 영어 ----
    await page.evaluateOnNewDocument(() => localStorage.setItem("moonpil.lang", "en"));
    await page.reload({ waitUntil: "domcontentloaded" });
    await waitForBoard(page);
    await page.waitForSelector(".guide-bubble", { timeout: 10000 });
    await settle();
    state = await guide(page);
    await shot(page, "en");
    check(
      "영어 화면에서는 가이드가 영어다",
      state.text === "Pick a tool and start working." && state.notes.join("|") === "Settings|Shortcuts and help" && state.next === "Next",
      `${state.text} / ${state.notes.join("|")} / ${state.next}`,
    );

    // ---- 다시는 보지 않기 ----
    await page.click(".guide-never");
    await settle();
    check("\"다시는 보지 않기\"를 누르면 가이드가 사라진다", !(await guide(page)).shown);
    await page.reload({ waitUntil: "domcontentloaded" });
    await waitForBoard(page);
    await sleep(1500);
    check("새로고침해도 다시 뜨지 않는다", !(await guide(page)).shown);
    await openNewBoard(page);
    await sleep(1500);
    check("같은 브라우저에서 새 보드를 만들어도 뜨지 않는다", !(await guide(page)).shown);

    const errors = unexpectedErrors(pageErrors);
    check("콘솔 오류가 없다", errors.length === 0, errors.join(" / "));
  },
  { guide: true },
);

finish();
