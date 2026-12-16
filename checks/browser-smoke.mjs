// 1단계 확인: 실제 브라우저에서 보드에 그린 것이 서버에 남고, 새로고침해도 그대로인가.
//
// 먼저 서버를 켠다:  npm run dev
// 실행:              node checks/browser-smoke.mjs [스크린샷을 둘 폴더]

import { join } from "node:path";
import {
  BASE,
  checker,
  drag,
  openNewBoard,
  serverElements,
  sleep,
  unexpectedErrors,
  waitForBoard,
  withBrowser,
} from "./lib.mjs";

const shotDir = process.argv[2];
const { check, finish } = checker();

await withBrowser(async (page, pageErrors) => {
  // 첫 화면의 쓰는 법: 이 서버 주소로 된 등록 명령과 #이름 안내 (F14).
  await page.goto(BASE, { waitUntil: "networkidle0" });
  const guide = await page.$eval(".howto", (element) => element.textContent).catch(() => "");
  check(
    "첫 화면에 이 서버 주소로 된 등록 명령과 #이름 안내가 있다",
    guide.includes(`claude mcp add --scope user --transport http moonpil ${BASE}/mcp`) && guide.includes("#all"),
    guide.slice(0, 60),
  );

  // 쓰는 법의 글이 서로 겹치거나 상자 밖으로 나가지 않는다. 넓은 화면과 휴대폰 너비에서 본다.
  for (const width of [1280, 390]) {
    await page.setViewport({ width, height: 800 });
    const broken = await page.evaluate(() => {
      const section = document.querySelector(".howto");
      const outer = section.getBoundingClientRect();
      const blocks = [...section.querySelectorAll("h2, p, .copy-line")].map((element) => ({
        text: element.textContent.slice(0, 20),
        box: element.getBoundingClientRect(),
      }));
      const bad = blocks.filter(
        ({ box }, i) =>
          box.left < outer.left || box.right > outer.right + 0.5 || box.bottom > outer.bottom + 0.5 ||
          (i > 0 && box.top < blocks[i - 1].box.bottom - 0.5),
      );
      return blocks.length < 7 ? [`글이 ${blocks.length}개뿐`] : bad.map(({ text }) => text);
    });
    check(`첫 화면의 쓰는 법이 겹치거나 넘치지 않는다 (너비 ${width})`, broken.length === 0, broken.join(" / "));
    if (shotDir) await page.screenshot({ path: join(shotDir, `smoke-0-landing-${width}.png`), fullPage: true });
  }
  await page.setViewport({ width: 1280, height: 800 });

  const code = await openNewBoard(page);
  check("새 보드가 만들어지고 서버와 연결된다", /^[a-z0-9]{24}$/.test(code), code);

  // 캔버스를 한 번도 누르지 않아 초점이 캔버스 밖에 있어도 숫자 단축키가 도구를 바꾼다.
  await page.keyboard.press("2");
  await page.waitForSelector('[data-testid="toolbar-rectangle"]:checked', { timeout: 2000 }).catch(() => {});
  const picked = await page.$$eval(".App-toolbar input[type=radio]:checked", (inputs) => inputs.map((input) => input.dataset.testid).join(","));
  check("캔버스를 누르기 전에도 숫자 단축키가 듣는다", picked === "toolbar-rectangle", picked || "없음");
  await page.keyboard.press("1");

  // 사각형 하나와 펜 획 하나를 그린다.
  await page.mouse.click(900, 600);
  await drag(page, "r", 300, 250, 520, 400);
  await page.keyboard.press("p");
  await page.mouse.move(600, 300);
  await page.mouse.down();
  for (let i = 1; i <= 30; i++) {
    await page.mouse.move(600 + i * 8, 300 + Math.sin(i / 3) * 60);
  }
  await page.mouse.up();
  await page.keyboard.press("Escape");

  await sleep(1500);
  if (shotDir) await page.screenshot({ path: join(shotDir, "smoke-1-drawn.png") });

  const saved = (await serverElements(code)).filter((element) => !element.isDeleted);
  const types = saved.map((element) => element.type).sort().join(",");
  check("그린 내용이 서버에 남는다", types === "freedraw,rectangle", types || "없음");

  // 새로고침하면 서버에 있던 것이 다시 화면에 나온다.
  // 보드 화면은 웹소켓이 열려 있어 "네트워크가 조용해질 때"를 기다리면 끝나지 않는다.
  await page.reload({ waitUntil: "domcontentloaded" });
  await waitForBoard(page);
  await sleep(1000);
  if (shotDir) await page.screenshot({ path: join(shotDir, "smoke-2-reloaded.png") });

  // 화면에 실제로 들어왔는지: 전체 선택 후 지우면 서버의 요소가 모두 삭제 표시가 된다.
  await page.mouse.click(900, 600);
  await page.keyboard.down("Meta");
  await page.keyboard.press("a");
  await page.keyboard.up("Meta");
  await page.keyboard.press("Backspace");
  await sleep(1500);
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

  // 없는 보드 주소를 일부러 열었으므로 404 한 건은 의도한 것이다.
  // ---- 메뉴 맨 아래의 언어 설정 ----
  const pickLanguage = async (value) => {
    await page.click(".main-menu-trigger");
    await page.waitForSelector(".dropdown-menu select.dropdown-select__language", { timeout: 5000 });
    const last = await page.evaluate(() => {
      const menu = document.querySelector(".dropdown-menu .dropdown-menu-container");
      return Boolean(menu?.lastElementChild?.querySelector("select.dropdown-select__language"));
    });
    if (shotDir) await page.screenshot({ path: join(shotDir, `smoke-language-${value}.png`) });
    await Promise.all([
      page.waitForNavigation({ waitUntil: "domcontentloaded" }),
      page.select(".dropdown-menu select.dropdown-select__language", value),
    ]);
    await waitForBoard(page);
    return last;
  };
  await page.goto(`${BASE}/b/${code}`, { waitUntil: "domcontentloaded" });
  await waitForBoard(page);
  // 앞에서 다 지웠으므로 하나를 다시 그려 둔다.
  await page.mouse.click(900, 600);
  await drag(page, "r", 400, 300, 560, 400);
  await page.keyboard.press("Escape");
  await sleep(1500);
  const before = await page.evaluate(() => document.documentElement.lang);
  const other = before.startsWith("ko") ? "en" : "ko";
  const atBottom = await pickLanguage(other);
  check("메뉴 맨 아래에 언어 설정이 있다", atBottom);
  const labels = await page.evaluate(() => [...document.querySelectorAll("button")].map((button) => button.textContent.trim()).join(" | "));
  check(
    "언어를 바꾸면 화면 문구가 바뀐다",
    // Excalidraw가 문서의 언어를 자기 코드(ko-KR)로 다시 적는다.
    (await page.evaluate(() => document.documentElement.lang)).startsWith(other) && labels.includes(other === "ko" ? "영역" : "Regions"),
    `${other}: ${labels.slice(0, 80)}`,
  );
  const kept = (await serverElements(code)).filter((element) => !element.isDeleted).map((element) => element.type);
  check("언어를 바꿔도 그린 것이 남아 있다", kept.join() === "rectangle", kept.join() || "없음");
  await pickLanguage(before);
  check("원래 언어로 되돌릴 수 있다", (await page.evaluate(() => document.documentElement.lang)).slice(0, 2) === before.slice(0, 2));

  // 가져다 쓴 것들의 라이선스 글을 화면과 함께 내려준다 (scripts/third-party-licenses.mjs).
  const notices = await fetch(`${BASE}/third-party-licenses.txt`).then((response) => (response.ok ? response.text() : ""));
  check(
    "가져다 쓴 것들의 라이선스 글을 내려준다",
    notices.includes("Copyright (c) 2020 Excalidraw") && notices.includes("Permission is hereby granted") && notices.includes("react@"),
    `${notices.length}자`,
  );

  const unexpected = unexpectedErrors(pageErrors, ["404"]);
  check("브라우저 콘솔에 오류가 없다", unexpected.length === 0, unexpected.slice(0, 3).join(" | "));
});

finish();
