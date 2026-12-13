// 4단계 확인: 시나리오 B. 에이전트가 다이어그램을 그리고, 서식 있는 도형을 그리고, 그것을 고치고 지운다.
// 에이전트 자리에는 이 스크립트가 앉아 /mcp에 직접 요청을 보낸다.
//
// 먼저 서버를 켠다:  npm run dev
// 실행:              node checks/agent-scenario-b.mjs [이미지를 둘 폴더]

import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { BASE, callTool, checker, drag, openNewBoard, serverElements, sleep, unexpectedErrors, withBrowser } from "./lib.mjs";

const shotDir = process.argv[2];
const { check, finish } = checker();
const save = (name, result) => {
  if (shotDir && result.images[0]) writeFileSync(join(shotDir, name), Buffer.from(result.images[0].data, "base64"));
};
const alive = async (code) => (await serverElements(code)).filter((element) => !element.isDeleted);
const idOf = (text, name) => text.match(new RegExp(`- ${name} -> id=(\\S+)`))?.[1];

await withBrowser(async (page, pageErrors) => {
  const board = await openNewBoard(page);
  await sleep(1500);

  const guide = await callTool("drawing_guide", {});
  check("그리기 안내문을 준다", !guide.isError && guide.text.includes("draw_diagram") && guide.text.includes("around") && guide.text.length > 3000, `${guide.text.length}자`);

  // ---- 빈 보드에 다이어그램 (시나리오 B-4: 영역이 아직 없다) ----
  const emptyRead = await callTool("read_region", { board, region: "all" });
  check("빈 보드를 읽으면 비어 있다고 알려 준다", !emptyRead.isError && emptyRead.text.includes("empty"), emptyRead.text.slice(0, 60));

  const badDiagram = await callTool("draw_diagram", { board, region: "all", mermaid: "graph TD\n  A[열다 --> " });
  check("잘못된 Mermaid는 이유와 함께 거절하고 아무것도 그리지 않는다", badDiagram.isError && (await alive(board)).length === 0, badDiagram.text.slice(0, 90));

  const diagram = await callTool("draw_diagram", {
    board,
    region: "all",
    mermaid: [
      "graph LR",
      "  A[입력 문장] --> B(토크나이저)",
      "  B --> C{어텐션}",
      "  C -->|가중치| D[출력]",
      "  style B fill:#a5d8ff,stroke:#1971c2",
    ].join("\n"),
  });
  save("agent-b-1-diagram.png", diagram);
  let elements = await alive(board);
  const types = (list) => list.map((element) => element.type).sort().join(",");
  check("다이어그램이 도형으로 그려진다 (상자 3, 마름모 1, 화살표 3)", !diagram.isError && elements.filter((e) => e.type === "arrow").length === 3 && elements.filter((e) => e.type === "diamond").length === 1 && elements.filter((e) => e.type === "rectangle").length === 3, types(elements));
  check("다이어그램의 글자가 도형 안의 글자로 들어간다", elements.some((e) => e.type === "text" && e.containerId && e.text.includes("토크나이저")));
  check("Mermaid의 style로 준 색이 반영된다", elements.some((e) => e.type === "rectangle" && e.backgroundColor === "#a5d8ff"));
  check("그린 뒤의 모습을 이미지로 돌려준다", diagram.images.length === 1 && diagram.text.includes("This is the region now"));
  check("다이어그램의 요소 id가 다른 것과 겹치지 않게 붙는다", elements.every((e) => /^moonpil-\d+-d\d+$/.test(e.id)), elements[0]?.id);

  // ---- Mermaid로 그린 것을 고친다 (시나리오 B-9: 에이전트가 자기 다이어그램을 수정한다) ----
  const diagramRead = await callTool("read_region", { board, region: "all" });
  const nodeLine = (label) => diagramRead.text.split("\n").find((lineText) => lineText.includes(`text="${label}"`)) ?? "";
  const nodeId = (label) => nodeLine(label).match(/id=(\S+)/)?.[1];
  const tokenizerId = nodeId("토크나이저");
  const inputId = nodeId("입력 문장");
  const outputId = nodeId("출력");
  check("읽은 목록에서 다이어그램의 노드를 글자로 찾을 수 있다", Boolean(tokenizerId && inputId && outputId), nodeLine("토크나이저"));
  check("다이어그램의 화살표가 무엇을 잇는지 목록에 나온다", diagramRead.text.includes(`from=${inputId} to=${tokenizerId}`));
  const inputBefore = elements.find((e) => e.id === inputId);
  const inputArrowBefore = elements.find((e) => e.type === "arrow" && e.startBinding?.elementId === inputId);
  const [, inputX, inputY] = nodeLine("입력 문장").match(/ x=(-?\d+) y=(-?\d+)/) ?? [];
  const diagramEdit = await callTool("edit_elements", {
    board,
    region: "all",
    edits: [
      { id: tokenizerId, text: "서브워드 토크나이저", fill: "green", color: "green" },
      { id: inputId, y: Number(inputY) + 120 },
      { id: outputId, delete: true },
    ],
  });
  save("agent-b-1b-diagram-edited.png", diagramEdit);
  elements = await alive(board);
  const tokenizerLabel = elements.find((e) => e.type === "text" && e.containerId === tokenizerId);
  const tokenizer = elements.find((e) => e.id === tokenizerId);
  check("다이어그램 노드의 글자와 색을 바꿀 수 있다", !diagramEdit.isError && tokenizerLabel?.originalText === "서브워드 토크나이저" && tokenizer.backgroundColor === "#b2f2bb", diagramEdit.text.split("\n")[0]);
  const inputAfter = elements.find((e) => e.id === inputId);
  const inputArrowAfter = elements.find((e) => e.id === inputArrowBefore?.id);
  check("다이어그램 노드를 옮기면 화살표가 따라온다", inputAfter && Math.abs(inputAfter.y - inputBefore.y - 120) < 1 && inputArrowAfter && inputArrowAfter.y > inputArrowBefore.y + 30, inputArrowAfter ? `노드 ${Math.round(inputAfter.y - inputBefore.y)}, 화살표 시작 ${Math.round(inputArrowAfter.y - inputArrowBefore.y)}` : "화살표 없음");
  check("다이어그램 노드를 지울 수 있다", !elements.some((e) => e.id === outputId) && !elements.some((e) => e.containerId === outputId));
  check("좌표를 그대로 써도 된다고 알려 준다 (보드 전체의 기준점이 움직이지 않는다)", Number(inputX) === Math.round(inputAfter.x - (inputBefore.x - Number(inputX))));

  // ---- 순서도가 아닌 다이어그램 ----
  const kinds = [
    ["시퀀스", "sequenceDiagram\n  participant U as 사용자\n  participant S as 서버\n  U->>S: 요청\n  S-->>U: 응답"],
    ["클래스", "classDiagram\n  class Animal {\n    +String name\n    +eat()\n  }\n  class Dog\n  Animal <|-- Dog"],
    ["묶음이 있는 순서도", "graph TD\n  A[로그인 요청] --> B{비밀번호가 맞는가}\n  B -->|예| C[토큰 발급]\n  subgraph 인증 서버\n    B\n    C\n  end"],
    ["상태", "stateDiagram-v2\n  [*] --> 대기\n  대기 --> 처리: 요청\n  처리 --> [*]"],
    ["원 그래프(도형으로 못 바꾸는 종류)", "pie title 비율\n  \"A\" : 60\n  \"B\" : 40"],
  ];
  for (const [label, definition] of kinds) {
    const countBefore = (await alive(board)).length;
    const result = await callTool("draw_diagram", { board, region: "all", mermaid: definition, preview: false });
    const now = await alive(board);
    const added = now.slice(countBefore);
    const summary = [...new Set(added.map((e) => e.type))].sort().join(",");
    check(`${label} 다이어그램이 그려진다`, !result.isError && now.length > countBefore, result.isError ? result.text.slice(0, 120) : `요소 ${now.length - countBefore}개: ${summary}`);
    if (!label.startsWith("원 그래프")) check(`${label} 다이어그램이 고칠 수 있는 도형이 된다`, !summary.includes("image") && added.length > 2, summary);
    if (summary === "image") {
      check(`${label}: 그림 한 장으로 들어갔다고 알려 준다`, result.text.includes("placed as one picture"));
    }
  }
  await sleep(2500);
  const pictures = (await alive(board)).filter((e) => e.type === "image");
  let stored = 0;
  for (const picture of pictures) {
    const response = await fetch(`${BASE}/api/boards/${board}/files/${picture.fileId}`);
    if (response.ok) stored++;
  }
  check("그림으로 들어간 다이어그램의 파일이 서버에 저장된다", pictures.length === 1 && stored === 1, `그림 ${pictures.length}장, 저장 ${stored}장`);
  elements = await alive(board);

  // 같은 내용을 한 번 더 그리면 겹치지 않고 아래에 놓인다.
  const firstBottom = Math.max(...elements.map((e) => e.y + e.height));
  const second = await callTool("draw_diagram", { board, region: "all", mermaid: "graph TD\n  X[하나] --> Y[둘]", preview: false });
  elements = await alive(board);
  const secondOnes = elements.filter((e) => e.type === "rectangle" && e.y > firstBottom);
  check("좌표를 안 주면 다음 다이어그램은 있던 것의 아래에 놓인다", !second.isError && secondOnes.length === 2 && second.images.length === 0, `첫 그림의 아래 끝 ${Math.round(firstBottom)}, 새 상자의 위 ${secondOnes.map((e) => Math.round(e.y)).join(",")}`);

  // ---- 영역 안에 서식 있는 도형 ----
  // 새 그림 쪽으로 화면이 옮겨 가는 동안에는 기다린다.
  await sleep(1500);
  await page.keyboard.press("Escape");
  await page.evaluate(() => document.querySelector(".excalidraw canvas.interactive").focus());
  const bounds = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
  check("화면 크기를 읽었다", bounds.width === 1280);
  // 화면이 다이어그램에 맞춰 옮겨졌으므로, 빈 곳을 찾기보다 새 영역을 화면 오른쪽 아래에 그린다.
  await page.mouse.click(1100, 740);
  await drag(page, "f", 60, 420, 1240, 780);
  await page.keyboard.press("Escape");
  await sleep(1500);
  const regions = await callTool("list_regions", { board });
  const regionName = regions.text.match(/#(\d+) \(/)?.[1];
  check("새 영역이 목록에 있다", Boolean(regionName), regions.text.replace(/\n/g, " "));
  const before = await callTool("read_region", { board, region: regionName });
  const [, regionWidth, regionHeight] = before.text.match(/: (\d+) x (\d+) units/) ?? [];
  const centerX = Math.round(regionWidth / 2);
  check(
    "그림을 보여 주려고 화면을 옮길 때 배율은 바꾸지 않는다 (영역이 화면에 그린 크기 그대로다)",
    regionWidth === "1180" && regionHeight === "360",
    `${regionWidth} x ${regionHeight}`,
  );

  const shapes = await callTool("draw_shapes", {
    board,
    region: regionName,
    shapes: [
      { type: "rectangle", x: 20, y: 60, width: Number(regionWidth) - 40, height: 170, fill: "gray", color: "gray", opacity: 40, rounded: true },
      { type: "text", x: centerX, y: 14, anchor: "center", text: "로그인 흐름", fontSize: 28 },
      { type: "rectangle", name: "app", x: 60, y: 100, width: 180, height: 80, rounded: true, color: "blue", fill: "blue", text: "앱" },
      { type: "rectangle", name: "auth", x: 380, y: 100, width: 180, height: 80, rounded: true, color: "purple", fill: "purple", text: "인증 서비스" },
      { type: "ellipse", name: "db", x: 700, y: 95, width: 180, height: 90, color: "green", fill: "green", fillStyle: "hachure", text: "DB" },
      { type: "arrow", from: "app", to: "auth", text: "토큰" },
      { type: "arrow", from: "auth", to: "db", strokeStyle: "dashed", endArrowhead: "triangle" },
      { type: "line", points: [[60, 250], [300, 250]], color: "red", strokeWidth: 4 },
    ],
  });
  save("agent-b-2-shapes.png", shapes);
  const [, imageWidth, imageHeight] = shapes.text.match(/The image is (\d+) x (\d+) px/) ?? [];
  check(
    "돌려준 이미지가 영역 전체를 담는다",
    Math.abs(imageWidth / imageHeight - regionWidth / regionHeight) < 0.02,
    `영역 ${regionWidth}x${regionHeight}, 이미지 ${imageWidth}x${imageHeight}`,
  );
  await sleep(600);
  if (shotDir) await page.screenshot({ path: join(shotDir, "agent-b-2-screen.png") });
  elements = await alive(board);
  const appId = idOf(shapes.text, "app");
  const authId = idOf(shapes.text, "auth");
  const dbId = idOf(shapes.text, "db");
  const byId = (id) => elements.find((element) => element.id === id);
  const app = byId(appId);
  const auth = byId(authId);
  check("이름 붙인 도형의 실제 id를 돌려준다", !shapes.isError && Boolean(app && auth && byId(dbId)), shapes.text.split("\n").slice(0, 4).join(" | "));
  check("바탕색, 둥근 모서리, 선 색이 들어간다", app?.backgroundColor === "#a5d8ff" && app.strokeColor === "#1971c2" && app.fillStyle === "solid" && app.roundness?.type === 3);
  check("빗금 채우기와 투명도가 들어간다", byId(dbId)?.fillStyle === "hachure" && elements.some((e) => e.opacity === 40 && e.backgroundColor === "#e9ecef"));
  check("색을 안 준 글자와 화살표는 검정이다", elements.some((e) => e.type === "text" && e.text === "로그인 흐름" && e.strokeColor === "#1e1e1e"));
  const title = elements.find((e) => e.type === "text" && e.text === "로그인 흐름");
  const frame = elements.find((e) => e.type === "frame");
  check("가운데 기준으로 준 글자가 실제로 가운데에 온다", title && Math.abs(title.x + title.width / 2 - (frame.x + centerX)) < 1.5, title ? `글자 가운데 ${Math.round(title.x + title.width / 2 - frame.x)}, 기준 ${centerX}` : "");
  const arrows = elements.filter((e) => e.type === "arrow" && e.frameId === frame.id);
  const firstArrow = arrows.find((e) => e.startBinding?.elementId === appId);
  check("화살표가 두 도형에 붙는다", firstArrow?.endBinding?.elementId === authId && app.boundElements.some((b) => b.id === firstArrow.id) && auth.boundElements.some((b) => b.id === firstArrow.id));
  const tip = firstArrow ? firstArrow.x + firstArrow.points[1][0] : 0;
  check("화살표가 도형의 가장자리에서 가장자리로 간다", firstArrow && Math.abs(firstArrow.x - (app.x + app.width + 6)) < 1.5 && Math.abs(tip - (auth.x - 6)) < 1.5, firstArrow ? `시작 ${Math.round(firstArrow.x - app.x - app.width)}, 끝 ${Math.round(auth.x - tip)}` : "");
  const dashed = arrows.find((e) => e.strokeStyle === "dashed");
  check("점선과 화살촉 모양이 들어간다", dashed?.endArrowhead === "triangle" && dashed.endBinding?.elementId === dbId);
  const line = elements.find((e) => e.type === "line" && e.frameId === frame.id);
  check("선에는 화살촉이 없고 굵기가 들어간다", line?.endArrowhead === null && line.strokeWidth === 4 && line.strokeColor === "#e03131");

  // 영역에 다 안 들어가는 그림
  const overflow = await callTool("draw_shapes", {
    board,
    region: regionName,
    shapes: [{ type: "rectangle", x: Number(regionWidth) - 60, y: 280, width: 200, height: 200, color: "orange", text: "넘침" }],
  });
  check("영역 밖으로 넘친 도형이 있으면 그렇다고 알려 준다", !overflow.isError && overflow.text.includes("1 of them did not fit inside"), overflow.text.split("\n").slice(0, 3).join(" | ").slice(0, 200));
  const overflowId = overflow.text.match(/id=(\S+) type=rectangle/)?.[1];
  await callTool("edit_elements", { board, region: regionName, edits: [{ id: overflowId, delete: true }], preview: false });

  const unknownName = await callTool("draw_shapes", { board, region: regionName, shapes: [{ type: "arrow", from: appId, to: "nowhere" }] });
  check("없는 이름을 잇는 화살표는 거절한다", unknownName.isError && unknownName.text.includes("nowhere"), unknownName.text.slice(0, 100));

  // ---- 읽기: 에이전트가 자기가 그린 것을 다시 본다 ----
  const read = await callTool("read_region", { board, region: regionName });
  const appLine = read.text.split("\n").find((lineText) => lineText.includes(`id=${appId} `)) ?? "";
  check("요소 목록에 바탕색, 글자, 에이전트가 그렸다는 표시가 있다", appLine.includes("fill=#a5d8ff") && appLine.includes('text="앱"') && appLine.includes("by=agent"), appLine);
  check("도형 안의 글자는 따로 나열하지 않는다", !read.text.split("\n").some((lineText) => lineText.includes("type=text") && lineText.includes('text="앱"')));
  check("화살표가 무엇과 무엇을 잇는지 적혀 있다", read.text.includes(`from=${appId} to=${authId}`));

  // ---- 고치기와 지우기 (시나리오 B-9) ----
  const edited = await callTool("edit_elements", {
    board,
    region: regionName,
    edits: [
      { id: authId, text: "인증 서버 (JWT 검증)", fill: "orange", color: "orange" },
      { id: appId, y: 40 },
      { id: dbId, delete: true },
      { id: line.id, strokeStyle: "dotted", color: "black" },
    ],
  });
  save("agent-b-3-edited.png", edited);
  await sleep(600);
  if (shotDir) await page.screenshot({ path: join(shotDir, "agent-b-3-screen.png") });
  elements = await alive(board);
  const authAfter = byId(authId);
  const authLabel = elements.find((e) => e.type === "text" && e.containerId === authId);
  check("고쳤다고 답하고 이미지를 돌려준다", !edited.isError && edited.text.includes("Changed 3 and deleted 1") && edited.images.length === 1, edited.text.split("\n")[0]);
  check("도형의 글자와 색이 바뀐다", authLabel?.originalText === "인증 서버 (JWT 검증)" && authAfter.backgroundColor === "#ffd8a8" && authAfter.strokeColor === "#f08c00", authLabel?.text);
  check("글자가 바뀐 도형 안에 들어 있다", authLabel && authLabel.x >= authAfter.x && authLabel.x + authLabel.width <= authAfter.x + authAfter.width + 1 && authLabel.y >= authAfter.y && authLabel.y + authLabel.height <= authAfter.y + authAfter.height + 1, authLabel ? `글자 ${Math.round(authLabel.width)}x${Math.round(authLabel.height)}, 도형 ${Math.round(authAfter.width)}x${Math.round(authAfter.height)}` : "");
  const appAfter = byId(appId);
  const movedArrow = elements.find((e) => e.id === firstArrow.id);
  const appLabel = elements.find((e) => e.type === "text" && e.containerId === appId);
  check("도형을 옮기면 안의 글자가 따라간다", Math.round(appAfter.y - frame.y) === 40 && appLabel && Math.abs(appLabel.y + appLabel.height / 2 - (appAfter.y + appAfter.height / 2)) < 1.5);
  check("옮긴 도형에 붙은 화살표가 따라간다", movedArrow && movedArrow.y < firstArrow.y - 20 && movedArrow.y > appAfter.y && movedArrow.y < appAfter.y + appAfter.height + 8, movedArrow ? `화살표 시작 y ${Math.round(firstArrow.y - frame.y)} → ${Math.round(movedArrow.y - frame.y)}` : "");
  check("지운 도형과 그 글자가 사라지고, 붙어 있던 화살표는 풀린다", !byId(dbId) && !elements.some((e) => e.containerId === dbId) && elements.find((e) => e.id === dashed.id)?.endBinding === null);
  check("선의 서식이 바뀐다", byId(line.id)?.strokeStyle === "dotted" && byId(line.id).strokeColor === "#1e1e1e");

  const frameEdit = await callTool("edit_elements", { board, region: regionName, edits: [{ id: frame.id, delete: true }] });
  check("영역 자체는 지우지 못한다", frameEdit.isError && frameEdit.text.includes("region"), frameEdit.text.slice(0, 90));
  const partly = await callTool("edit_elements", { board, region: regionName, edits: [{ id: appId, fill: "red" }, { id: "없는-id", delete: true }] });
  elements = await alive(board);
  check("하나라도 잘못되면 아무것도 바꾸지 않는다", partly.isError && byId(appId).backgroundColor === "#a5d8ff", partly.text.slice(0, 90));

  // ---- 새로고침해도 그대로인가 ----
  const countBefore = (await alive(board)).length;
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForSelector(".sync-connected", { timeout: 20000 });
  await sleep(1500);
  const afterReload = await alive(board);
  check("새로고침해도 그린 것이 그대로다", afterReload.length === countBefore, `${countBefore} → ${afterReload.length}`);

  // 변환기는 도형으로 못 바꾸는 다이어그램을 만나면 콘솔에 오류를 남기고 그림으로 넘긴다. 예상한 동작이다.
  // ---- 도형 안의 글자가 낱말 가운데에서 끊기지 않는다 ----
  const everything = await alive(board);
  const hostOf = (label) => everything.find((host) => host.id === label.containerId);
  const allLabels = everything.filter((e) => e.type === "text" && e.containerId);
  const brokenAny = allLabels.filter((label) => label.text.replace(/\n/g, " ") !== label.originalText.replace(/\n/g, " "));
  check("화살표 위의 글자도 낱말 사이에서만 줄이 나뉜다", brokenAny.length === 0, brokenAny.map((label) => JSON.stringify(label.text)).slice(0, 3).join(", "));
  const labels = allLabels.filter((label) => !["arrow", "line"].includes(hostOf(label)?.type));
  const broken = labels.filter((label) => label.text.replace(/\n/g, " ") !== label.originalText.replace(/\n/g, " "));
  check(
    "도형 안의 글자는 낱말 사이에서만 줄이 나뉜다 (한글이 낱말 가운데에서 끊기지 않는다)",
    labels.length >= 8 && broken.length === 0,
    `글자 ${labels.length}개 중 ${broken.length}개: ${broken.map((label) => JSON.stringify(label.text)).slice(0, 3).join(", ")}`,
  );
  const wide = labels.filter((label) => {
    const host = everything.find((e) => e.id === label.containerId);
    const room = host.type === "diamond" ? host.width / 2 - 10 : host.type === "ellipse" ? (host.width / 2) * Math.SQRT2 - 10 : host.width - 10;
    return label.width > room + 1;
  });
  check("글자가 도형 밖으로 나가지 않는다", wide.length === 0, wide.map((label) => label.originalText).join(", "));

  const unexpected = unexpectedErrors(pageErrors, ["Error processing Mermaid diagram"]);
  check("브라우저 콘솔에 오류가 없다", unexpected.length === 0, unexpected.slice(0, 3).join(" | "));
});

finish();
