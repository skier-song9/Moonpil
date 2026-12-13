// 색 테마 확인: 화면에 Excalidraw의 보라·파랑이 남아 있지 않고 Moonpil의 초록이 쓰이는가.
// 밝은 테마와 어두운 테마를 모두 본다.
//
// 먼저 서버를 켠다:  npm run dev
// 실행:              node checks/browser-theme.mjs [스크린샷을 둘 폴더]

import { join } from "node:path";
import { BASE, checker, drag, openNewBoard, sleep, unexpectedErrors, withBrowser } from "./lib.mjs";

const shotDir = process.argv[2];
const { check, finish } = checker();

/** 화면에서 색상별 픽셀 수를 센다. clip을 주면 그 부분만 본다. */
async function countHues(page, clip) {
  const shot = await page.screenshot({ encoding: "base64", ...(clip ? { clip } : {}) });
  return page.evaluate(async (data) => {
    const image = new Image();
    image.src = `data:image/png;base64,${data}`;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext("2d");
    context.drawImage(image, 0, 0);
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
    let blue = 0;
    let green = 0;
    let firstBlue = null;
    for (let i = 0; i < pixels.length; i += 4) {
      const r = pixels[i] / 255;
      const g = pixels[i + 1] / 255;
      const b = pixels[i + 2] / 255;
      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      const delta = max - min;
      if (delta < 0.12) continue; // 무채색
      const lightness = (max + min) / 2;
      const saturation = delta / (1 - Math.abs(2 * lightness - 1));
      if (saturation < 0.25) continue;
      let hue;
      if (max === r) hue = ((g - b) / delta) % 6;
      else if (max === g) hue = (b - r) / delta + 2;
      else hue = (r - g) / delta + 4;
      hue = (hue * 60 + 360) % 360;
      if (hue >= 195 && hue <= 290) {
        blue++;
        if (!firstBlue) {
          const index = i / 4;
          firstBlue = { x: index % canvas.width, y: Math.floor(index / canvas.width), rgb: [pixels[i], pixels[i + 1], pixels[i + 2]] };
        }
      } else if (hue >= 90 && hue <= 160) {
        green++;
      }
    }
    return { blue, green, firstBlue };
  }, shot);
}

const variables = (page, names) =>
  page.evaluate((list) => {
    const style = getComputedStyle(document.querySelector(".excalidraw"));
    return Object.fromEntries(list.map((name) => [name, style.getPropertyValue(name).trim().toLowerCase()]));
  }, names);

/** var()로 적힌 변수가 실제로 무슨 색이 되는지 본다. */
const resolved = (page, name) =>
  page.evaluate((variable) => {
    const probe = document.createElement("div");
    probe.style.color = `var(${variable})`;
    document.querySelector(".excalidraw").appendChild(probe);
    const color = getComputedStyle(probe).color;
    probe.remove();
    return color;
  }, name);

const noBlue = (label, result) =>
  check(
    label,
    result.blue === 0 && result.green > 0,
    result.blue === 0 ? `초록 ${result.green}픽셀` : `파랑·보라 ${result.blue}픽셀, 첫 위치 (${result.firstBlue.x}, ${result.firstBlue.y}) rgb(${result.firstBlue.rgb})`,
  );

// 왼쪽의 속성 패널에는 요소에 칠할 색(파랑 포함)이 늘어서 있다. 그것은 테마가 아니므로 빼고 본다.
const BESIDE_PROPERTIES = { x: 270, y: 0, width: 1010, height: 800 };
// 속성 패널에서 색 고르는 칸 아래쪽 (선 굵기, 투명도 막대 등).
const PROPERTIES_BELOW_COLORS = { x: 0, y: 212, width: 230, height: 500 };
/** 아무것도 고르지 않은 상태로 만든다. 그러면 속성 패널이 닫힌다. */
async function deselect(page) {
  await page.keyboard.press("Escape");
  await page.keyboard.press("v");
  await page.mouse.click(1000, 700);
  await sleep(300);
}

await withBrowser(async (page, pageErrors) => {
  // 첫 화면
  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  await page.waitForSelector(".button.primary");
  const landingButton = await page.$eval(".button.primary", (element) => getComputedStyle(element).backgroundColor);
  check("첫 화면의 주 버튼이 초록(#2E7D32)이다", landingButton === "rgb(46, 125, 50)", landingButton);
  if (shotDir) await page.screenshot({ path: join(shotDir, "theme-0-landing.png") });

  await openNewBoard(page);
  await page.mouse.click(900, 700);

  // ---- 밝은 테마 ----
  let vars = await variables(page, ["--color-selection"]);
  check("밝은 테마: 선택 테두리 색이 #388e3c이다", vars["--color-selection"] === "#388e3c", vars["--color-selection"]);
  check("밝은 테마: 주 색이 #2E7D32이다", (await resolved(page, "--color-primary")) === "rgb(46, 125, 50)", await resolved(page, "--color-primary"));
  check("밝은 테마: 고른 도구의 바탕이 #C8E6C9이다", (await resolved(page, "--color-surface-primary-container")) === "rgb(200, 230, 201)");
  check("밝은 테마: 링크 색이 초록이다", (await resolved(page, "--link-color")) === "rgb(46, 125, 50)");

  // 사각형과 화살표를 그린다. 영역도 하나 만든다.
  await drag(page, "r", 420, 260, 620, 380);
  await drag(page, "a", 700, 300, 900, 420);
  await drag(page, "f", 380, 480, 760, 640);
  await page.keyboard.press("Escape");
  await sleep(300);

  // 사각형을 고른 상태: 선택 테두리와 손잡이
  await page.keyboard.press("v");
  await page.mouse.click(420, 320);
  await sleep(400);
  if (shotDir) await page.screenshot({ path: join(shotDir, "theme-1-light-selected.png") });
  noBlue("밝은 테마: 요소를 골랐을 때 파랑·보라가 없다", await countHues(page, BESIDE_PROPERTIES));
  const outline = await countHues(page, { x: 400, y: 240, width: 240, height: 160 });
  check("밝은 테마: 고른 요소의 둘레에 초록 선택 테두리가 보인다", outline.green > 200 && outline.blue === 0, `초록 ${outline.green}픽셀`);
  noBlue("밝은 테마: 속성 패널(투명도 막대 등)에 파랑·보라가 없다", await countHues(page, PROPERTIES_BELOW_COLORS));

  // 화살표를 고르고 점을 고치는 상태: 꺾이는 점의 손잡이
  await page.mouse.click(800, 360);
  await sleep(300);
  await page.mouse.click(800, 360, { clickCount: 2 });
  await sleep(300);
  await page.mouse.move(700, 300);
  await sleep(300);
  if (shotDir) await page.screenshot({ path: join(shotDir, "theme-2-light-arrow.png") });
  noBlue("밝은 테마: 화살표의 점을 고칠 때 파랑·보라가 없다", await countHues(page, BESIDE_PROPERTIES));
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");

  // 사각형을 영역 위로 끌어가는 중: 대상 영역에 뜨는 테두리
  await page.mouse.move(420, 320);
  await page.mouse.down();
  await page.mouse.move(500, 520, { steps: 8 });
  await sleep(300);
  if (shotDir) await page.screenshot({ path: join(shotDir, "theme-3-light-drag-into-region.png") });
  noBlue("밝은 테마: 요소를 영역으로 끌 때 파랑·보라가 없다", await countHues(page, BESIDE_PROPERTIES));
  await page.mouse.up();
  await deselect(page);

  // 메뉴와 Moonpil 패널을 연 상태
  await page.click(".main-menu-trigger");
  await sleep(300);
  if (shotDir) await page.screenshot({ path: join(shotDir, "theme-4-light-menu.png") });
  noBlue("밝은 테마: 메뉴를 열었을 때 파랑·보라가 없다", await countHues(page));
  await page.keyboard.press("Escape");
  await page.click(".top-button.accent");
  await page.waitForSelector(".pair-code");
  await sleep(300);
  if (shotDir) await page.screenshot({ path: join(shotDir, "theme-5-light-connect.png") });
  noBlue("밝은 테마: 에이전트 연결 패널에 파랑·보라가 없다", await countHues(page));
  await page.click(".top-button.accent");

  // 도움말 대화 상자 (body 아래에 따로 그려지는 화면에도 테마가 먹는지)
  await page.keyboard.press("?");
  await sleep(500);
  if (shotDir) await page.screenshot({ path: join(shotDir, "theme-6-light-help.png") });
  noBlue("밝은 테마: 도움말 대화 상자에 파랑·보라가 없다", await countHues(page));
  await page.keyboard.press("Escape");

  // ---- 어두운 테마 ----
  await page.click(".main-menu-trigger");
  await page.evaluate(() => {
    const items = [...document.querySelectorAll(".dropdown-menu-item")];
    items.find((item) => /어두운|Dark/i.test(item.textContent)).click();
  });
  await sleep(500);
  const isDark = await page.$eval(".excalidraw", (element) => element.classList.contains("theme--dark"));
  check("어두운 테마로 바뀐다", isDark);
  vars = await variables(page, ["--color-selection"]);
  check("어두운 테마: 선택 테두리 색이 #1b5e20이다", vars["--color-selection"] === "#1b5e20", vars["--color-selection"]);
  check("어두운 테마: 주 색이 #81C784이다", (await resolved(page, "--color-primary")) === "rgb(129, 199, 132)", await resolved(page, "--color-primary"));
  check("어두운 테마: 고른 도구의 바탕이 #1B5E20이다", (await resolved(page, "--color-surface-primary-container")) === "rgb(27, 94, 32)");

  await page.mouse.click(900, 700);
  await page.mouse.click(500, 500);
  await sleep(400);
  if (shotDir) await page.screenshot({ path: join(shotDir, "theme-7-dark-selected.png") });
  noBlue("어두운 테마: 요소를 골랐을 때 파랑·보라가 없다", await countHues(page, BESIDE_PROPERTIES));
  noBlue("어두운 테마: 속성 패널(투명도 막대 등)에 파랑·보라가 없다", await countHues(page, PROPERTIES_BELOW_COLORS));

  await deselect(page);
  await page.click(".main-menu-trigger");
  await sleep(300);
  if (shotDir) await page.screenshot({ path: join(shotDir, "theme-8-dark-menu.png") });
  noBlue("어두운 테마: 메뉴를 열었을 때 파랑·보라가 없다", await countHues(page));
  await page.keyboard.press("Escape");
  await page.click(".top-button.accent");
  await page.waitForSelector(".pair-code");
  await sleep(300);
  if (shotDir) await page.screenshot({ path: join(shotDir, "theme-9-dark-connect.png") });
  noBlue("어두운 테마: 에이전트 연결 패널에 파랑·보라가 없다", await countHues(page));
  const panelBackground = await page.$eval(".connect-panel", (element) => getComputedStyle(element).backgroundColor);
  check("어두운 테마: Moonpil 패널도 어두운 바탕이 된다", panelBackground === "rgb(35, 35, 41)", panelBackground);

  const unexpected = unexpectedErrors(pageErrors);
  check("브라우저 콘솔에 오류가 없다", unexpected.length === 0, unexpected.slice(0, 3).join(" | "));
});

finish();
