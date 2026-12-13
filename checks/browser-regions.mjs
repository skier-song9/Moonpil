// 2단계 확인: 영역 두 개를 만들고 이름을 바꿀 수 있는가.
// 영역별 이미지와 요소 목록이 서버에 올라오는가.
//
// 먼저 서버를 켠다:  npm run dev
// 실행:              node checks/browser-regions.mjs [이미지를 둘 폴더]

import { writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  BASE,
  checker,
  drag,
  getJson,
  openNewBoard,
  REGION_UPLOAD_WAIT_MS,
  sleep,
  unexpectedErrors,
  waitForBoard,
  withBrowser,
} from "./lib.mjs";

const shotDir = process.argv[2];
const { check, finish } = checker();

async function regionsByName(code) {
  const { body } = await getJson(`/api/boards/${code}/regions`);
  return new Map(body.regions.map((region) => [region.name, region]));
}

async function saveImage(code, id, file) {
  const response = await fetch(`${BASE}/api/boards/${code}/regions/${id}/image`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (shotDir) writeFileSync(join(shotDir, file), bytes);
  return { type: response.headers.get("Content-Type"), bytes };
}

await withBrowser(async (page, pageErrors) => {
  const code = await openNewBoard(page);
  await page.mouse.click(900, 700);

  // 왼쪽에 사각형과 글자, 오른쪽에 원을 그린다.
  // 화면 왼쪽 끝에는 Excalidraw의 속성 패널이 뜨므로 그 오른쪽에서 그린다.
  await drag(page, "r", 320, 220, 520, 340);
  await page.keyboard.press("t");
  await page.mouse.click(350, 380);
  await page.keyboard.type("backend");
  await page.keyboard.press("Escape");
  await drag(page, "o", 760, 240, 900, 380);

  // 영역 두 개: 왼쪽 것들을 감싸는 영역, 오른쪽 원을 감싸는 영역.
  await drag(page, "f", 280, 180, 580, 440);
  await drag(page, "f", 700, 190, 960, 430);
  await page.keyboard.press("Escape");
  await sleep(REGION_UPLOAD_WAIT_MS);
  if (shotDir) await page.screenshot({ path: join(shotDir, "regions-1-created.png") });

  let regions = await regionsByName(code);
  check(
    "영역 두 개에 순번 이름이 붙고 보드 전체와 함께 서버에 올라온다",
    regions.has("1") && regions.has("2") && regions.has("all") && regions.size === 3,
    [...regions.keys()].join(", "),
  );

  const first = regions.get("1");
  const detail = first ? (await getJson(`/api/boards/${code}/regions/${first.id}`)).body : null;
  const types = detail ? detail.elements.map((element) => element.type).sort().join(",") : "";
  check("영역 1의 요소 목록에 그 안의 사각형과 글자만 들어 있다", types === "rectangle,text", types || "없음");
  const text = detail?.elements.find((element) => element.type === "text");
  check("글자 요소에 내용이 들어 있다", text?.text === "backend", text?.text);
  const rectangle = detail?.elements.find((element) => element.type === "rectangle");
  check(
    "요소의 좌표가 영역의 왼쪽 위를 기준으로 한다",
    rectangle && Math.abs(rectangle.x - 40) <= 2 && Math.abs(rectangle.y - 40) <= 2,
    rectangle ? `x=${rectangle.x}, y=${rectangle.y}` : "",
  );
  check(
    "영역이 작으면 이미지 크기가 영역 크기와 같다 (좌표 1 = 1픽셀)",
    detail && detail.imageWidth === detail.width && detail.imageHeight === detail.height,
    detail ? `영역 ${detail.width}x${detail.height}, 이미지 ${detail.imageWidth}x${detail.imageHeight}` : "",
  );

  if (first) {
    const image = await saveImage(code, first.id, "regions-region1.png");
    const isPng = image.bytes.subarray(1, 4).toString("ascii") === "PNG";
    check("영역 1의 이미지를 받을 수 있다", image.type === "image/png" && isPng, `${image.bytes.length}바이트`);
  }
  await saveImage(code, "all", "regions-all.png");

  // 영역 1의 이름을 캔버스에서 바꾼다: 영역 이름을 두 번 누르고 새 이름을 친다.
  await page.mouse.click(284, 169, { count: 2 });
  await sleep(300);
  await page.keyboard.down("Meta");
  await page.keyboard.press("a");
  await page.keyboard.up("Meta");
  await page.keyboard.type("설계 초안");
  await page.keyboard.press("Enter");
  await sleep(500);

  // 영역 2의 이름을 영역 메뉴에서 바꾼다.
  await page.click(".region-menu .top-button");
  await page.click('.region-edit[aria-label$=": 2"]');
  const input = await page.waitForSelector(".region-rename input");
  await input.click({ count: 3 });
  // 이미 쓰는 이름은 받아 주지 않는다.
  await page.keyboard.type("#설계  초안");
  await page.keyboard.press("Enter");
  check("이미 쓰는 이름으로는 바꿀 수 없다", (await page.$(".region-error")) !== null);
  await input.click({ count: 3 });
  await page.keyboard.type("db");
  await page.keyboard.press("Enter");
  await sleep(300);
  const menu = await page.$$eval(".region-name", (buttons) => buttons.map((button) => button.textContent.trim()));
  check("영역 메뉴에 #이름이 나온다", menu.includes("#설계 초안") && menu.includes("#db"), menu.join(" / "));
  await page.click(".region-menu .top-button");

  await sleep(REGION_UPLOAD_WAIT_MS);
  if (shotDir) await page.screenshot({ path: join(shotDir, "regions-2-renamed.png") });
  regions = await regionsByName(code);
  check(
    "이름을 바꾸면 서버에도 바뀐 이름으로 올라온다",
    regions.has("설계 초안") && regions.has("db") && regions.size === 3,
    [...regions.keys()].join(", "),
  );

  // 영역 안에 새로 그리면 그 영역만 다시 올라온다.
  const before = (await regionsByName(code)).get("db");
  await drag(page, "r", 780, 270, 860, 330);
  await page.keyboard.press("Escape");
  await sleep(REGION_UPLOAD_WAIT_MS);
  const after = (await regionsByName(code)).get("db");
  check(
    "영역 안에 새로 그리면 요소 목록이 갱신된다",
    before && after && after.elementCount === before.elementCount + 1 && after.updatedAt > before.updatedAt,
    before && after ? `${before.elementCount}개 → ${after.elementCount}개` : "",
  );

  // 영역을 지우면 서버에서도 사라진다. 영역 2의 테두리를 눌러 고른 뒤 지운다.
  await page.keyboard.press("v");
  await page.mouse.click(700, 300);
  await page.keyboard.press("Backspace");
  await sleep(REGION_UPLOAD_WAIT_MS);
  regions = await regionsByName(code);
  check("영역을 지우면 서버에서도 사라진다", !regions.has("db") && regions.has("설계 초안"), [...regions.keys()].join(", "));

  // 새로고침해도 이름이 유지되고, 영역이 다시 번호로 바뀌지 않는다.
  await page.reload({ waitUntil: "domcontentloaded" });
  await waitForBoard(page);
  await sleep(REGION_UPLOAD_WAIT_MS);
  regions = await regionsByName(code);
  check("새로고침해도 영역 이름이 그대로다", regions.has("설계 초안") && regions.has("all") && regions.size === 2, [...regions.keys()].join(", "));

  // 큰 영역: 화면을 50%로 줄이고 넓게 그리면 이미지의 긴 변이 1568픽셀로 줄어든다.
  await page.mouse.click(1000, 740);
  for (let i = 0; i < 5; i++) {
    await page.keyboard.down("Meta");
    await page.keyboard.press("Minus");
    await page.keyboard.up("Meta");
  }
  await drag(page, "f", 240, 500, 1240, 780);
  await page.keyboard.press("Escape");
  await sleep(REGION_UPLOAD_WAIT_MS);
  regions = await regionsByName(code);
  const big = regions.get("1");
  const bigDetail = big ? (await getJson(`/api/boards/${code}/regions/${big.id}`)).body : null;
  check(
    "큰 영역은 이미지의 긴 변을 1568픽셀로 줄여서 올린다",
    bigDetail && bigDetail.width > 1900 && bigDetail.imageWidth === 1568 && bigDetail.imageHeight < bigDetail.height,
    bigDetail ? `영역 ${bigDetail.width}x${bigDetail.height}, 이미지 ${bigDetail.imageWidth}x${bigDetail.imageHeight}` : "영역 없음",
  );

  const unexpected = unexpectedErrors(pageErrors);
  check("브라우저 콘솔에 오류가 없다", unexpected.length === 0, unexpected.slice(0, 3).join(" | "));
});

finish();
