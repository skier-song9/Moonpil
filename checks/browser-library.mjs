// 라이브러리 확인: 공개 라이브러리 사이트에서 "추가"를 눌러 돌아오면 보던 보드의 라이브러리에 들어가고,
// 새로고침해도 남는가. 보드 주소가 사이트로 넘어가지 않는가. (libraries.excalidraw.com에서 묶음 하나를 실제로 받아 온다.)
//
// 먼저 서버를 켠다:  npm run dev
// 실행:              node checks/browser-library.mjs [스크린샷을 둘 폴더]

import { join } from "node:path";
import { checker, openNewBoard, sleep, unexpectedErrors, waitForBoard, withBrowser } from "./lib.mjs";

const shotDir = process.argv[2];
const { check, finish } = checker();
const LIBRARY = "https://libraries.excalidraw.com/libraries/jumpingrivers/r.excalidrawlib";

const savedCount = (page) =>
  page.evaluate(
    () =>
      new Promise((resolve) => {
        const request = indexedDB.open("pilgi", 1);
        request.onupgradeneeded = () => request.result.createObjectStore("library");
        request.onerror = () => resolve(-1);
        request.onsuccess = () => {
          const get = request.result.transaction("library").objectStore("library").get("items");
          get.onsuccess = () => resolve(Array.isArray(get.result) ? get.result.length : 0);
          get.onerror = () => resolve(-1);
        };
      }),
  );

async function openLibrary(page) {
  await page.evaluate(() => {
    const trigger = document.querySelector(".sidebar-trigger, .default-sidebar-trigger");
    trigger?.click();
  });
  await sleep(800);
}

await withBrowser(async (page, pageErrors) => {
  // 추가할지 묻는 것은 브라우저의 기본 확인 창이다. 사용자가 "확인"을 누른 것으로 한다.
  const asked = [];
  page.on("dialog", (dialog) => {
    asked.push(dialog.message());
    dialog.accept();
  });
  await openNewBoard(page);
  const boardUrl = page.url();
  check("처음에는 라이브러리가 비어 있다", (await savedCount(page)) === 0);

  await openLibrary(page);
  const browse = await page.evaluate(() => {
    const link = [...document.querySelectorAll("a")].find((anchor) => anchor.href.includes("libraries.excalidraw.com"));
    return link ? link.href : "";
  });
  const boardCode = new URL(boardUrl).pathname.split("/").pop();
  check("'둘러보기' 링크가 돌아올 주소를 달고 있다", browse.includes("/library-return"), browse.slice(0, 120));
  check("그 링크에 보드 코드가 들어 있지 않다 (보드 주소를 바깥 사이트에 넘기지 않는다)", browse !== "" && !browse.includes(boardCode));

  // 사이트는 새 탭으로 이 주소를 연다. 그래서 보드가 처음 열리는 것과 같다.
  await page.goto("about:blank");
  await page.goto(`${new URL(boardUrl).origin}/library-return#addLibrary=${encodeURIComponent(LIBRARY)}&token=check`, { waitUntil: "domcontentloaded" });
  await waitForBoard(page);
  check("돌아오면 보던 보드로 간다", new URL(page.url()).pathname === new URL(boardUrl).pathname, page.url().slice(0, 80));
  await sleep(3000);
  await sleep(1500);
  const added = await savedCount(page);
  check("추가할지 한 번 묻는다", asked.length === 1, asked.join(" | "));
  check("확인하면 묶음이 라이브러리에 저장된다", added > 0, `저장된 항목 ${added}개`);
  check("주소에서 추가 표시가 지워진다 (새로고침해도 다시 묻지 않는다)", !page.url().includes("addLibrary"), page.url());
  if (shotDir) await page.screenshot({ path: join(shotDir, "library-2-added.png") });

  await page.goto(boardUrl, { waitUntil: "domcontentloaded" });
  await page.reload({ waitUntil: "domcontentloaded" });
  await waitForBoard(page);
  await sleep(1500);
  await openLibrary(page);
  const shown = await page.evaluate(() => document.querySelectorAll(".library-unit__dragger, .library-unit:not(.library-unit--skeleton) svg").length);
  check("새로고침해도 라이브러리에 남아 있다", (await savedCount(page)) === added && shown > 0, `저장 ${await savedCount(page)}개, 패널에 보이는 것 ${shown}개`);
  check("새로고침할 때 다시 묻지 않는다", asked.length === 1);
  if (shotDir) await page.screenshot({ path: join(shotDir, "library-3-reloaded.png") });

  const unexpected = unexpectedErrors(pageErrors);
  check("브라우저 콘솔에 오류가 없다", unexpected.length === 0, unexpected.slice(0, 3).join(" | "));
});

finish();
