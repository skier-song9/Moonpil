// 보드 만료 확인 (F11, F12): 화면에 만료 시각이 보이는가. 시간이 지나면 보드가 서버에서 지워지고,
// 열어 둔 화면이 그것을 알리는가. 지워지기 전에 내보낸 파일로 새 보드에서 되살릴 수 있는가.
//
// 만료를 기다려야 하므로 만료를 짧게 한 서버가 따로 필요하다:
//   npm run build
//   npx wrangler dev --port 8790 --persist-to .wrangler/state-expiry --var BOARD_TTL_MS:20000
// 실행:
//   MOONPIL_URL=http://127.0.0.1:8790 node checks/browser-expiry.mjs

import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  checker,
  drag,
  getJson,
  openNewBoard,
  openViaMenu,
  serverElements,
  sleep,
  unexpectedErrors,
  waitForBoard,
  withBrowser,
} from "./lib.mjs";

const { check, finish } = checker();
const work = mkdtempSync(join(tmpdir(), "moonpil-expiry-"));
const downloads = join(work, "downloads");
mkdirSync(downloads);

// 빨간 PNG (40x20).
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAACgAAAAUCAIAAABwJOjsAAAAJElEQVR4nGO4Iyc3IIhh1OJRi0ctHrV41OJRi0ctHrV45FgMAAu5ay6grAKsAAAAAElFTkSuQmCC",
  "base64",
);
const imagePath = join(work, "dot.png");
writeFileSync(imagePath, PNG);

await withBrowser(async (page, pageErrors) => {
  // 내보내기가 파일 선택 창을 띄우지 않고 내려받기로 저장하게 한다 (화면 없는 Chrome에서는 그 창을 다룰 수 없다).
  await page.evaluateOnNewDocument(() => {
    // Excalidraw가 쓰는 파일 저장 라이브러리는 "showOpenFilePicker"가 있는지로 새 방식을 고른다.
    for (const name of ["showOpenFilePicker", "showSaveFilePicker"]) {
      delete Window.prototype[name];
      delete window[name];
    }
  });
  const session = await page.createCDPSession();
  await session.send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: downloads });
  page.on("dialog", (dialog) => dialog.accept());

  const code = await openNewBoard(page);
  const info = await getJson(`/api/boards/${code}`);
  const left = info.body.expiresAt - Date.now();
  if (!(left > 0 && left < 120_000)) {
    console.log(`이 서버의 만료가 ${Math.round(left / 1000)}초 뒤다. 위의 설명대로 만료를 짧게 한 서버에서 돌려야 한다.`);
    check("만료를 짧게 한 서버다", false);
    finish();
  }

  // 1. 화면에 만료 시각이 보인다.
  const badge = await page.$eval(".sync-badge", (element) => element.textContent);
  check("상태 표시에 만료 시각이 보인다", (await page.$(".sync-expiry")) !== null, badge);
  await page.click(".sync-badge");
  const panel = await page.$eval(".status-panel", (element) => element.textContent).catch(() => "");
  check("상태 표시를 누르면 보관 기간 안내와 지워질 시각이 나온다", (await page.$(".expiry-time")) !== null, panel.slice(0, 60));
  await page.click(".sync-badge");

  // 2. 그리고 이미지를 넣은 뒤 파일로 내보낸다.
  await page.mouse.click(900, 700);
  await drag(page, "r", 300, 200, 500, 320);
  await page.keyboard.press("Escape");
  await openViaMenu(page, imagePath);
  await sleep(2000);
  await page.click(".main-menu-trigger");
  await page.evaluate(() => {
    const items = [...document.querySelectorAll(".dropdown-menu-item")];
    items.find((item) => /Save to|다른 이름으로 저장/.test(item.textContent)).click();
  });
  await page.waitForSelector(".Modal button", { timeout: 5000 });
  await page.evaluate(() => {
    const buttons = [...document.querySelectorAll(".Modal button")];
    buttons.find((button) => /Save to file|파일로 저장|Export to file|파일로 내보내기/.test(button.textContent + button.getAttribute("aria-label"))).click();
  });
  let saved = null;
  for (let i = 0; i < 20 && !saved; i++) {
    await sleep(250);
    saved = readdirSync(downloads, { withFileTypes: true }).find((entry) => entry.name.endsWith(".excalidraw"))?.name ?? null;
  }
  const file = saved ? JSON.parse(readFileSync(join(downloads, saved), "utf8")) : null;
  const fileTypes = file ? file.elements.filter((element) => !element.isDeleted).map((element) => element.type).sort() : [];
  check(
    "내보낸 파일에 사각형과 이미지, 이미지 파일의 내용이 들어 있다",
    fileTypes.join(",") === "image,rectangle" && Object.values(file.files ?? {}).some((entry) => entry.dataURL?.startsWith("data:image/")),
    saved ?? "내려받은 파일 없음",
  );
  await page.keyboard.press("Escape");

  // 3. 쓰지 않고 두면 보드가 지워지고, 열어 둔 화면이 그것을 알린다.
  const expired = await page
    .waitForSelector(".expired-banner", { timeout: 90_000 })
    .then(() => true)
    .catch(() => false);
  check("쓰지 않고 두면 열어 둔 화면에 만료 안내가 뜬다", expired);
  check("상태 표시가 만료됨으로 바뀐다", (await page.$(".sync-expired")) !== null);
  check("서버에서 보드가 지워진다", (await getJson(`/api/boards/${code}`)).status === 404);

  // 4. 내보낸 파일을 새 보드에서 열면 되살아난다.
  if (saved) {
    const code2 = await openNewBoard(page);
    await page.mouse.click(900, 700);
    await openViaMenu(page, join(downloads, saved));
    await sleep(2500);
    await page.reload({ waitUntil: "domcontentloaded" });
    await waitForBoard(page);
    await sleep(1500);
    const elements = (await serverElements(code2)).filter((element) => !element.isDeleted);
    const image = elements.find((element) => element.type === "image");
    const stored = image ? await getJson(`/api/boards/${code2}/files/${image.fileId}`) : null;
    check(
      "내보낸 파일을 새 보드에서 열고 새로고침해도 사각형과 이미지가 남는다",
      elements.map((element) => element.type).sort().join(",") === "image,rectangle" && stored?.status === 200,
      elements.map((element) => element.type).join(",") || "없음",
    );
  }

  const unexpected = unexpectedErrors(pageErrors);
  check("브라우저 콘솔에 오류가 없다", unexpected.length === 0, unexpected.slice(0, 3).join(" | "));
});

finish();
