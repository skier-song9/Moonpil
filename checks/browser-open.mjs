// "열기" 확인: 메뉴의 열기로 일반 이미지를 고르면 보드에 들어가는가.
// 새로고침해도 남고, 영역의 이미지에 함께 들어가는가. 보드를 저장한 파일도 열리는가.
//
// 먼저 서버를 켠다:  npm run dev
// 실행:              node checks/browser-open.mjs [이미지를 둘 폴더]

import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import zlib from "node:zlib";
import {
  BASE,
  checker,
  drag,
  getJson,
  openNewBoard,
  serverElements,
  sleep,
  unexpectedErrors,
  waitForBoard,
  withBrowser,
} from "./lib.mjs";

const shotDir = process.argv[2];
const { check, finish } = checker();
const work = mkdtempSync(join(tmpdir(), "pilgi-open-"));

// ---- 시험용 파일 만들기 --------------------------------------------------------

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buffer) {
  let c = 0xffffffff;
  for (const byte of buffer) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const head = Buffer.alloc(4);
  head.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const tail = Buffer.alloc(4);
  tail.writeUInt32BE(crc32(body));
  return Buffer.concat([head, body, tail]);
}
/** 왼쪽 절반은 빨강, 오른쪽 절반은 파랑인 PNG. 보드에 들어갔는지 색으로 알아본다. */
function twoColorPng(width, height) {
  const rows = [];
  for (let y = 0; y < height; y++) {
    const row = Buffer.alloc(1 + width * 3);
    for (let x = 0; x < width; x++) {
      const [r, g, b] = x < width / 2 ? [220, 30, 30] : [30, 60, 220];
      row[1 + x * 3] = r;
      row[2 + x * 3] = g;
      row[3 + x * 3] = b;
    }
    rows.push(row);
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", zlib.deflateSync(Buffer.concat(rows))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const imagePath = join(work, "photo.png");
writeFileSync(imagePath, twoColorPng(400, 200));
const bigImagePath = join(work, "big.png");
writeFileSync(bigImagePath, twoColorPng(4000, 2000));
const textPath = join(work, "notes.txt");
writeFileSync(textPath, "그림이 아닌 파일");
const scenePath = join(work, "saved.excalidraw");
writeFileSync(
  scenePath,
  JSON.stringify({
    type: "excalidraw",
    version: 2,
    source: "pilgi-check",
    elements: [
      {
        id: "loaded-rect",
        type: "rectangle",
        x: 100,
        y: 100,
        width: 180,
        height: 90,
        angle: 0,
        strokeColor: "#1e1e1e",
        backgroundColor: "transparent",
        fillStyle: "solid",
        strokeWidth: 2,
        strokeStyle: "solid",
        roughness: 1,
        opacity: 100,
        groupIds: [],
        frameId: null,
        roundness: null,
        seed: 1,
        version: 3,
        versionNonce: 1,
        isDeleted: false,
        boundElements: null,
        updated: 1,
        link: null,
        locked: false,
      },
    ],
    appState: {},
    files: {},
  }),
);

/** 메뉴의 "열기"를 눌러 파일을 고른다. */
async function openViaMenu(page, path) {
  await page.click(".main-menu-trigger");
  const [chooser] = await Promise.all([
    page.waitForFileChooser({ timeout: 10000 }),
    page.evaluate(() => {
      const items = [...document.querySelectorAll(".dropdown-menu-item")];
      const open = items.find((item) => ["열기", "Open"].includes(item.textContent.trim()));
      open.click();
    }),
  ]);
  await chooser.accept([path]);
}

/** 화면의 한 점이 무슨 색인지 스크린샷에서 읽는다. */
async function pixel(page, x, y) {
  const shot = await page.screenshot({ clip: { x, y, width: 1, height: 1 }, encoding: "base64" });
  return page.evaluate(async (data) => {
    const image = new Image();
    image.src = `data:image/png;base64,${data}`;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = 1;
    canvas.height = 1;
    const context = canvas.getContext("2d");
    context.drawImage(image, 0, 0);
    return [...context.getImageData(0, 0, 1, 1).data].slice(0, 3);
  }, shot);
}
const isRed = ([r, g, b]) => r > 180 && g < 90 && b < 90;
const isBlue = ([r, g, b]) => b > 180 && r < 90 && g < 120;

await withBrowser(async (page, pageErrors) => {
  const code = await openNewBoard(page);
  await page.mouse.click(900, 700);
  page.on("dialog", (dialog) => dialog.accept());

  // 1. 일반 이미지를 연다.
  await openViaMenu(page, imagePath);
  await sleep(2000);
  if (shotDir) await page.screenshot({ path: join(shotDir, "open-1-image.png") });
  let elements = (await serverElements(code)).filter((element) => !element.isDeleted);
  const image = elements.find((element) => element.type === "image");
  check("열기로 일반 이미지를 고르면 보드에 이미지가 들어간다", Boolean(image) && elements.length === 1, elements.map((element) => element.type).join(",") || "없음");
  check("이미지가 원래 비율(2:1)로 들어간다", image && Math.abs(image.width / image.height - 2) < 0.01, image ? `${Math.round(image.width)}x${Math.round(image.height)}` : "");
  check("화면 가운데에 그림이 보인다", isRed(await pixel(page, 540, 400)) && isBlue(await pixel(page, 740, 400)));
  const stored = image ? await getJson(`/api/boards/${code}/files/${image.fileId}`) : null;
  check("이미지 파일이 서버에 올라간다", stored?.status === 200 && stored.body.dataURL.startsWith("data:image/png"));

  // 2. 새로고침해도 그림이 남는다.
  await page.reload({ waitUntil: "domcontentloaded" });
  await waitForBoard(page);
  await sleep(2500);
  if (shotDir) await page.screenshot({ path: join(shotDir, "open-2-reloaded.png") });
  check("새로고침해도 그림이 보인다", isRed(await pixel(page, 540, 400)) && isBlue(await pixel(page, 740, 400)));

  // 3. 이미지를 영역으로 감싸면 영역 이미지에 그림이 들어간다.
  await page.mouse.click(900, 700);
  await drag(page, "f", 400, 260, 880, 540);
  await page.keyboard.press("Escape");
  await sleep(2500);
  const regions = (await getJson(`/api/boards/${code}/regions`)).body.regions;
  const region = regions.find((item) => item.name === "1");
  const regionImage = region ? Buffer.from(await (await fetch(`${BASE}/api/boards/${code}/regions/${region.id}/image`)).arrayBuffer()) : null;
  if (shotDir && regionImage) writeFileSync(join(shotDir, "open-3-region.png"), regionImage);
  const regionDetail = region ? (await getJson(`/api/boards/${code}/regions/${region.id}`)).body : null;
  check(
    "영역의 요소 목록에 이미지가 있고, 영역 이미지가 빈 그림보다 크다",
    regionDetail?.elements.some((element) => element.type === "image") && regionImage.length > 3000,
    regionImage ? `${regionImage.length}바이트` : "영역 없음",
  );

  // 4. 큰 이미지는 줄여서 넣는다.
  await openViaMenu(page, bigImagePath);
  await sleep(3000);
  elements = (await serverElements(code)).filter((element) => !element.isDeleted);
  const images = elements.filter((element) => element.type === "image");
  const big = images.find((element) => element.id !== image.id);
  const bigStored = big ? await getJson(`/api/boards/${code}/files/${big.fileId}`) : null;
  check("큰 이미지(4000x2000)도 들어가고 서버에 올라간다", images.length === 2 && bigStored?.status === 200, bigStored ? `data URL ${bigStored.body.dataURL.length}자` : "");

  // 5. 그림이 아닌 파일은 안내만 하고 보드를 건드리지 않는다.
  await openViaMenu(page, textPath);
  await sleep(1000);
  const toast = await page.$eval(".Toast", (element) => element.textContent).catch(() => "");
  elements = (await serverElements(code)).filter((element) => !element.isDeleted);
  check("열 수 없는 파일은 안내문을 보여 주고 보드는 그대로다", toast.length > 0 && elements.length === 3, toast.slice(0, 40));

  // 6. 보드를 저장한 파일을 열면 내용이 그것으로 바뀐다.
  await openViaMenu(page, scenePath);
  await sleep(2000);
  elements = await serverElements(code);
  const alive = elements.filter((element) => !element.isDeleted);
  check(
    "저장한 보드 파일을 열면 보드의 내용이 그 파일의 내용으로 바뀐다",
    alive.length === 1 && alive[0].id === "loaded-rect",
    alive.map((element) => element.type).join(",") || "없음",
  );
  await page.reload({ waitUntil: "domcontentloaded" });
  await waitForBoard(page);
  await sleep(1500);
  const afterReload = (await serverElements(code)).filter((element) => !element.isDeleted);
  check("새로고침해도 이전 내용이 되살아나지 않는다", afterReload.length === 1 && afterReload[0].id === "loaded-rect");

  const unexpected = unexpectedErrors(pageErrors);
  check("브라우저 콘솔에 오류가 없다", unexpected.length === 0, unexpected.slice(0, 3).join(" | "));
});

finish();
