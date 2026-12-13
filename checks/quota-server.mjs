// 보드 저장소의 무료 한도(하루 쓰기 행 등)를 다 썼을 때, 서버가 알리고 화면이 베타 안내를 띄우는가.
//
// 서버를 시험용 설정으로 켠다. QUOTA_TEST_FROM 시각(밀리초) 뒤로는 보드 저장소 쓰기가 한도 초과처럼 실패한다.
// 그 시각을 이 확인에도 MOONPIL_QUOTA_FROM으로 알려 준다. 서버를 켠 뒤 1분 안에 돌린다.
//
//   FROM=$(( $(date +%s) * 1000 + 90000 ))
//   npx wrangler dev --port 8792 --var QUOTA_TEST_FROM:$FROM
//   MOONPIL_URL=http://127.0.0.1:8792 MOONPIL_QUOTA_FROM=$FROM node checks/quota-server.mjs

import { BASE, callTool, checker, drag, openNewBoard, serverElements, sleep, unexpectedErrors, waitForBoard, withBrowser } from "./lib.mjs";

const from = Number(process.env.MOONPIL_QUOTA_FROM);
if (!from) {
  console.log("MOONPIL_QUOTA_FROM이 없다. 파일 맨 위의 설명대로 서버를 켜고 돌린다.");
  process.exit(1);
}
if (Date.now() > from - 30_000) {
  console.log("한도가 차는 시각까지 30초도 남지 않았다. 서버를 더 늦은 시각으로 다시 켠다.");
  process.exit(1);
}

const { check, finish } = checker();
const isBeta = (text) => /베타|beta/i.test(text ?? "");

await withBrowser(async (page, pageErrors) => {
  // 한도가 차기 전: 보드를 만들고 사각형을 그리고 에이전트를 연결한다.
  const code = await openNewBoard(page);
  await page.mouse.click(900, 600);
  await drag(page, "r", 300, 250, 500, 400);
  await page.keyboard.press("Escape");
  await page.click(".connect-menu .top-button");
  const pairElement = await page.waitForSelector(".pair-code", { timeout: 10000 });
  const pairCode = await pairElement.evaluate((element) => element.textContent.trim());
  await page.keyboard.press("Escape");
  const connected = await callTool("connect_board", { code: pairCode });
  const board = connected.text.match(/Board id: ([a-z0-9]{24})/)?.[1];
  check("한도가 차기 전에는 그리고 연결할 수 있다", board === code && (await serverElements(code)).some((element) => element.type === "rectangle"));

  await sleep(Math.max(0, from - Date.now()) + 500);

  // 한도가 찬 뒤.
  await page.mouse.click(900, 600);
  await drag(page, "o", 600, 250, 760, 380);
  await page.keyboard.press("Escape");
  const banner = await page.waitForSelector(".quota-banner", { timeout: 10000 }).catch(() => null);
  check("저장하지 못하면 보드 위에 베타 안내가 뜬다", isBeta(await banner?.evaluate((element) => element.textContent)));
  const stored = await serverElements(code);
  check("저장하지 못한 것은 서버에 없고, 저장된 것은 여전히 읽힌다", !stored.some((element) => element.type === "ellipse") && stored.some((element) => element.type === "rectangle"));

  const created = await fetch(`${BASE}/api/boards`, { method: "POST" });
  const createdBody = await created.json().catch(() => null);
  check("새 보드를 만들려 하면 서버가 한도를 다 썼다고 알린다 (503)", created.status === 503 && createdBody?.error === "quota_exhausted", `${created.status}`);

  const drawn = await callTool("draw_shapes", { board, region: "all", shapes: [{ type: "text", x: 0, y: 0, text: "hi" }] });
  check("에이전트가 그리려 하면 한도를 다 썼다고, 사용자에게 전할 문장과 함께 알린다", drawn.isError && drawn.text.includes("free usage limit") && drawn.text.includes("베타"), drawn.text.slice(0, 80));

  // 다시 열어도 보드는 열리고(읽기는 된다) 그린 것이 보인다.
  await page.reload({ waitUntil: "domcontentloaded" });
  await waitForBoard(page);
  check("한도가 찬 뒤에도 보드는 열린다", (await page.$(".quota-message")) === null);

  const errors = unexpectedErrors(pageErrors, ["503"]);
  check("브라우저 콘솔에 오류가 없다", errors.length === 0, errors.join(" | "));
});

finish();
