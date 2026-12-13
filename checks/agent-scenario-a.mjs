// 3단계 확인: 시나리오 A. 에이전트가 보드에 연결해 영역을 읽고, 그 위에 표시를 그린다.
// 에이전트 자리에는 이 스크립트가 앉아 /mcp에 직접 요청을 보낸다.
//
// 먼저 서버를 켠다:  npm run dev
// 실행:              node checks/agent-scenario-a.mjs [이미지를 둘 폴더]

import { writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  BASE,
  callTool,
  checker,
  drag,
  getJson,
  mcp,
  openNewBoard,
  sendElements,
  serverElements,
  sleep,
  unexpectedErrors,
  waitForBoard,
  withBrowser,
} from "./lib.mjs";

const shotDir = process.argv[2];
const { check, finish } = checker();

await withBrowser(async (page, pageErrors) => {
  const code = await openNewBoard(page);
  await page.mouse.click(900, 700);

  // 사용자가 그린 것: 사각형과 글자, 그것을 감싸는 영역 1.
  await drag(page, "r", 320, 220, 520, 340);
  await page.keyboard.press("t");
  await page.mouse.click(350, 380);
  await page.keyboard.type("backend");
  await page.keyboard.press("Escape");
  await drag(page, "f", 280, 180, 680, 480);
  await page.keyboard.press("Escape");
  await sleep(500);

  // 보드 화면에서 짧은 연결 코드를 받는다.
  await page.click(".connect-menu .top-button");
  const pairElement = await page.waitForSelector(".pair-code", { timeout: 10000 });
  const pairCode = await pairElement.evaluate((element) => element.textContent.trim());
  const sentence = await page.$eval(".connect-panel .copy-value", (element) => element.textContent);
  check("연결 패널에 짧은 코드와 붙여넣을 문장이 나온다", /^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(pairCode) && sentence.includes(pairCode), sentence);
  await page.click(".connect-menu .top-button");

  // ---- 여기부터 에이전트가 하는 일 ----

  const init = await mcp("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "check", version: "0" } });
  check("MCP 서버가 사용 안내문을 준다", typeof init.instructions === "string" && init.instructions.includes("#name"));
  const tools = (await mcp("tools/list")).tools.map((tool) => tool.name).join(",");
  check(
    "도구 일곱 개가 있다",
    tools === "connect_board,list_regions,read_region,drawing_guide,draw_shapes,draw_diagram,edit_elements",
    tools,
  );

  const wrong = await callTool("connect_board", { code: "ZZZZ-ZZZZ" });
  check("틀린 코드는 받아 주지 않는다", wrong.isError);

  const connected = await callTool("connect_board", { code: pairCode });
  const board = connected.text.match(/Board id: ([a-z0-9]{24})/)?.[1];
  check("짧은 코드로 연결하면 보드 id를 받는다", !connected.isError && board === code, connected.text.split("\n")[0]);
  check("연결 결과에 영역 목록이 있다", connected.text.includes("#1 (400 x 300)"), connected.text.split("\n").filter((line) => line.startsWith("-")).join(" "));

  const read = await callTool("read_region", { board, region: "#1" });
  check("영역을 읽으면 이미지가 함께 온다", !read.isError && read.images.length === 1 && read.images[0].mimeType === "image/png");
  check("읽은 내용이 지금 화면의 것이라고 알려 준다", read.text.includes("right now") && read.text.includes("1 pixel = 1 unit"));
  const rectangleId = read.text.match(/id=(\S+) type=rectangle x=40 y=40/)?.[1];
  check("요소 목록에 사각형과 글자가 좌표와 함께 있다", Boolean(rectangleId) && read.text.includes('text="backend"'), read.text.split("\n").filter((line) => line.startsWith("- id")).join(" | "));
  if (shotDir) writeFileSync(join(shotDir, "agent-a-read.png"), Buffer.from(read.images[0].data, "base64"));

  const missing = await callTool("read_region", { board, region: "없는 영역" });
  check("없는 영역을 읽으면 있는 영역을 알려 준다", missing.isError && missing.text.includes("#1"));

  const bad = await callTool("draw_shapes", { board, region: "1", shapes: [{ type: "ellipse", x: 10 }] });
  check("잘못된 도형은 이유와 함께 거절한다", bad.isError && bad.text.includes("shapes[0]"), bad.text);

  const unknownTarget = await callTool("draw_shapes", { board, region: "1", shapes: [{ type: "ellipse", around: "nope" }] });
  check("없는 요소를 둘러싸라고 하면 그리지 않고 알려 준다", unknownTarget.isError && unknownTarget.text.includes("nope"), unknownTarget.text);

  const drawn = await callTool("draw_shapes", {
    board,
    region: "#1",
    shapes: [
      { type: "ellipse", around: rectangleId },
      { type: "arrow", points: [[330, 60], [270, 90]], color: "blue" },
      { type: "text", x: 300, y: 30, text: "여기를 고치세요" },
      { type: "rectangle", x: 20, y: 240, width: 120, height: 40, color: "#2f9e44", text: "ok" },
    ],
  });
  check("도형 네 개를 그렸다고 답한다", !drawn.isError && drawn.text.includes("Drew 4 element(s)"), drawn.text.split("\n")[0]);
  await sleep(800);
  if (shotDir) await page.screenshot({ path: join(shotDir, "agent-a-drawn.png") });

  let elements = (await serverElements(code)).filter((element) => !element.isDeleted);
  const frame = elements.find((element) => element.type === "frame");
  const agentMade = elements.filter((element) => element.id.startsWith("moonpil-"));
  const ellipse = agentMade.find((element) => element.type === "ellipse");
  const rectangle = elements.find((element) => element.id === rectangleId);
  const inFrame = agentMade.filter((element) => element.frameId === frame.id).map((element) => element.type).sort().join(",");
  check(
    "영역 안에 들어가는 도형만 영역에 속하고, 삐져나가는 것은 잘리지 않게 밖에 둔다",
    agentMade.length === 5 && inFrame === "arrow,rectangle,text",
    `전체 ${agentMade.map((element) => element.type).join(",")} / 영역 안 ${inFrame}`,
  );
  check(
    "원이 빨간색이고 사각형을 감싼다",
    ellipse?.strokeColor === "#e03131" &&
      ellipse.x < rectangle.x &&
      ellipse.y < rectangle.y &&
      ellipse.x + ellipse.width > rectangle.x + rectangle.width &&
      ellipse.y + ellipse.height > rectangle.y + rectangle.height,
  );
  const arrow = agentMade.find((element) => element.type === "arrow");
  check(
    "화살표가 영역 기준 좌표에 놓인다",
    arrow && Math.abs(arrow.x - (frame.x + 330)) < 1 && Math.abs(arrow.y - (frame.y + 60)) < 1 && arrow.strokeColor === "#1971c2",
  );

  const reread = await callTool("read_region", { board, region: "1" });
  check("다시 읽으면 에이전트가 그린 도형이 목록에 있다", reread.text.includes("type=ellipse") && reread.text.includes("여기를 고치세요"));
  if (shotDir) writeFileSync(join(shotDir, "agent-a-reread.png"), Buffer.from(reread.images[0].data, "base64"));

  // 보드 전체(#all)에 그릴 때: 첫 그림이 보드의 범위를 넓혀도, 다시 읽지 않은 두 번째 그림은
  // 에이전트가 본 이미지의 좌표 그대로 놓여야 한다.
  const whole = await callTool("read_region", { board, region: "all" });
  check("보드 전체를 읽을 수 있다", !whole.isError && whole.images.length === 1 && whole.text.includes("Region #all"));
  await callTool("draw_shapes", { board, region: "all", shapes: [{ type: "rectangle", x: -300, y: -200, width: 50, height: 50, color: "blue" }] });
  await callTool("draw_shapes", { board, region: "all", shapes: [{ type: "rectangle", x: -100, y: -200, width: 50, height: 50, color: "green" }] });
  await sleep(500);
  elements = (await serverElements(code)).filter((element) => !element.isDeleted);
  const blue = elements.find((element) => element.type === "rectangle" && element.strokeColor === "#1971c2");
  const green = elements.find((element) => element.type === "rectangle" && element.strokeColor === "#2f9e44" && element.width === 50);
  check(
    "보드 전체에 연달아 그려도 좌표의 기준이 흔들리지 않는다",
    blue && green && Math.abs(green.x - blue.x - 200) < 1 && Math.abs(green.y - blue.y) < 1,
    blue && green ? `간격 ${Math.round(green.x - blue.x)}, ${Math.round(green.y - blue.y)}` : "도형 없음",
  );

  // ---- 보드 화면이 닫혀 있을 때 ----

  await page.goto("about:blank");
  await sleep(500);
  const offlineRead = await callTool("read_region", { board, region: "1" });
  check(
    "보드가 닫혀 있어도 마지막 내용을 읽을 수 있고, 닫혀 있다고 알려 준다",
    !offlineRead.isError && offlineRead.images.length === 1 && offlineRead.text.includes("not open on any device"),
  );
  check("영역 이미지를 올린 뒤로 그 안에서 바뀐 것이 없으면 빠진 획이 있다고 하지 않는다", !offlineRead.text.includes("changed after this picture"));
  // 화면이 영역을 올리기 전에 잠든 경우를 흉내 낸다: 요소는 서버에 갔지만 영역 이미지는 그 전의 것이다.
  // 획은 영역 오른쪽 밖에서 시작해 왼쪽으로 그어 영역 안으로 들어온다. 펜 획의 x, y는 첫 점이다.
  const regionNow = await getJson(`/api/boards/${code}/regions/${frame.id}`);
  await sendElements(code, [
    {
      id: "late-stroke",
      type: "freedraw",
      version: 2,
      versionNonce: 1,
      isDeleted: false,
      x: regionNow.body.x + regionNow.body.width + 30,
      y: regionNow.body.y + 50,
      width: 80,
      height: 20,
      points: [
        [0, 0],
        [-80, 20],
      ],
      pressures: [],
      simulatePressure: true,
      updated: Date.now() + 5000,
    },
  ]);
  const staleRead = await callTool("read_region", { board, region: "1" });
  check("영역 이미지를 올린 뒤에 그 안이 바뀌었으면 최근 획이 빠졌을 수 있다고 알린다", staleRead.text.includes("changed after this picture"));
  const queued = await callTool("draw_shapes", { board, region: "1", shapes: [{ type: "text", x: 20, y: 200, text: "나중에 보임" }] });
  check("보드가 닫혀 있으면 그림을 맡아 두었다고 답한다", !queued.isError && queued.text.includes("not open on any device"), queued.text.slice(0, 80));

  await page.goto(`${BASE}/b/${code}`, { waitUntil: "domcontentloaded" });
  await waitForBoard(page);
  await sleep(1500);
  elements = (await serverElements(code)).filter((element) => !element.isDeleted);
  const later = elements.filter((element) => element.type === "text" && element.text === "나중에 보임");
  check("보드를 다시 열면 맡아 둔 그림이 그려진다", later.length === 1 && later[0].frameId === frame.id);
  const afterReopen = await callTool("read_region", { board, region: "1" });
  check("다시 연 뒤에는 지금 화면의 내용을 읽는다", afterReopen.text.includes("right now") && afterReopen.text.includes("나중에 보임"));

  await page.reload({ waitUntil: "domcontentloaded" });
  await waitForBoard(page);
  await sleep(1500);
  elements = (await serverElements(code)).filter((element) => !element.isDeleted);
  check(
    "새로고침해도 같은 그림이 두 번 그려지지 않는다",
    elements.filter((element) => element.id.startsWith("moonpil-")).length === 8,
    `${elements.filter((element) => element.id.startsWith("moonpil-")).length}개`,
  );
  if (shotDir) await page.screenshot({ path: join(shotDir, "agent-a-final.png") });

  const expired = await callTool("list_regions", { board: "aaaaaaaaaaaaaaaaaaaaaaaa" });
  check("없는 보드 id는 받아 주지 않는다", expired.isError);

  const unexpected = unexpectedErrors(pageErrors);
  check("브라우저 콘솔에 오류가 없다", unexpected.length === 0, unexpected.slice(0, 3).join(" | "));
});

finish();
