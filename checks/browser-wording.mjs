// 이름 확인: 화면에 "Excalidraw"라는 글자가 보이지 않는가. 한국어와 영어 화면을 각각 본다.
// Excalidraw의 화면 문구에 들어 있는 이름은 빌드할 때 Moonpil로 바꾼다 (vite.config.ts의 UI_NAMES).
// 보는 것은 화면에 나오는 글자와, 마우스를 올리거나 화면 낭독기가 읽는 글자(title, aria-label, placeholder, alt)다.
// 링크의 주소(공개 라이브러리 사이트, 도움말의 문서 링크)와 파일 확장자는 이름이 아니므로 보지 않는다.
// 다만 도움말의 "문제 제보하기"는 Moonpil의 이슈로 가는지 본다 (vite.config.ts의 ISSUE_LINKS).
// 파일을 저장하거나 고르는 창의 파일 종류 이름도 바꾸지만, 브라우저가 띄우는 창이라 여기서는 볼 수 없다.
// 그쪽은 찾는 글자가 정해진 횟수만큼 나오지 않으면 빌드가 멈추는 것으로 지킨다.
//
// 먼저 서버를 켠다:  npm run dev
// 실행:              node checks/browser-wording.mjs
import { checker, openNewBoard, sleep, unexpectedErrors, withBrowser } from "./lib.mjs";

const { check, finish } = checker();

/** 지금 화면에서 이름이 들어간 글자를 모은다. */
const findName = (page) =>
  page.evaluate(() => {
    const name = /excalidraw/i;
    const found = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (["SCRIPT", "STYLE"].includes(node.parentElement?.tagName ?? "")) continue;
      if (name.test(node.nodeValue)) found.push(node.nodeValue.trim().slice(0, 80));
    }
    for (const element of document.querySelectorAll("[title], [aria-label], [placeholder], [alt]")) {
      for (const attribute of ["title", "aria-label", "placeholder", "alt"]) {
        const value = element.getAttribute(attribute);
        if (value && name.test(value)) found.push(`${attribute}="${value.slice(0, 80)}"`);
      }
    }
    if (name.test(document.title)) found.push(`title: ${document.title}`);
    return [...new Set(found)];
  });

for (const language of ["ko", "en"]) {
  await withBrowser(async (page, pageErrors) => {
    await page.evaluateOnNewDocument((value) => localStorage.setItem("moonpil.lang", value), language);
    await openNewBoard(page);
    const look = async (where) => {
      const found = await findName(page);
      check(`${language}: ${where}에 Excalidraw라는 글자가 없다`, found.length === 0, found.join(" / "));
    };
    const closeAll = async () => {
      await page.keyboard.press("Escape");
      await sleep(300);
      await page.keyboard.press("Escape");
      await sleep(300);
    };

    await look("보드 화면");

    // 왼쪽 위 메뉴와 거기서 여는 창.
    await page.click(".main-menu-trigger");
    await page.waitForSelector(".dropdown-menu");
    await look("메뉴");
    for (const [testId, where] of [
      ["json-export-button", "저장 창"],
      ["image-export-button", "이미지 내보내기 창"],
      ["help-menu-item", "도움말 창"],
    ]) {
      if (!(await page.$(".dropdown-menu"))) {
        await page.click(".main-menu-trigger");
        await page.waitForSelector(".dropdown-menu");
      }
      await page.click(`[data-testid="${testId}"]`);
      await page.waitForSelector(".Modal", { timeout: 5000 });
      await sleep(500);
      await look(where);
      if (testId === "help-menu-item") {
        const issues = await page.$$eval(".Modal a", (links) => links.map((link) => link.href).filter((href) => href.includes("/issues")));
        check(
          `${language}: 도움말의 문제 제보 링크가 Moonpil의 이슈 작성 화면으로 간다`,
          issues.join() === "https://github.com/skier-song9/Moonpil/issues/new",
          issues.join(" / ") || "없음",
        );
      }
      await closeAll();
    }

    // 도구 모음 끝의 "더 보기"와 Mermaid 창.
    await page.click(".App-toolbar__extra-tools-trigger");
    await page.waitForSelector(".App-toolbar__extra-tools-dropdown");
    await look("도구 더 보기");
    const mermaid = await page.evaluateHandle(() =>
      [...document.querySelectorAll(".App-toolbar__extra-tools-dropdown button")].find((button) => /mermaid/i.test(button.textContent)),
    );
    await mermaid.click();
    await page.waitForSelector(".Modal", { timeout: 5000 });
    // 창의 내용은 따로 받아 오므로 조금 기다린다.
    await sleep(1500);
    await look("Mermaid 창");
    const mermaidTitle = await page.evaluate(() =>
      [...document.querySelectorAll(".Modal *")].some((element) => element.children.length === 0 && /Mermaid/.test(element.textContent)),
    );
    check(`${language}: Mermaid 창이 열렸다`, mermaidTitle);
    await closeAll();

    // 라이브러리 패널: 기본 묶음이 들어온 뒤에 묶음 위의 제목이 나온다.
    await page.click(".sidebar-trigger");
    await page.waitForSelector(".library-menu-items-container__header--excal", { timeout: 20000 });
    const heading = await page.$eval(".library-menu-items-container__header--excal", (element) => element.textContent.trim());
    check(
      `${language}: 받아 온 묶음의 제목이 Moonpil 라이브러리다`,
      heading === (language === "ko" ? "Moonpil 라이브러리" : "Moonpil Library"),
      heading,
    );
    await look("라이브러리 패널");

    const errors = unexpectedErrors(pageErrors);
    check(`${language}: 콘솔 오류가 없다`, errors.length === 0, errors.join(" / "));
  });
}

finish();
