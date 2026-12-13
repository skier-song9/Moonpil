// 남용 방지 확인 (F16): 보드 하나의 크기 한도와 요청 횟수 한도가 지켜지는가.
// 한도에 닿아도 지우는 변경은 받는가. 가득 찼을 때 화면이 알리는가.
//
// 먼저 서버를 켠다:  npm run dev
// 실행:              node checks/server-limits.mjs
//
// 보드 몇 개에 모두 60 MB쯤을 올린다. 같은 곳에서 보드를 1분에 20개 넘게 만들면 막히므로(접속한 곳마다의 한도),
// 다른 확인을 막 돌렸다면 1분 쉬었다가 돌린다.

import { BASE, callTool, checker, drag, openNewBoard, serverElements, sleep, unexpectedErrors, waitForBoard, withBrowser } from "./lib.mjs";

const { check, finish } = checker();

const MB = 1_000_000;

async function newBoard() {
  const response = await fetch(`${BASE}/api/boards`, { method: "POST" });
  return (await response.json()).code;
}

/** 실패하면 1초 쉬고 다시 보낸다 (요청 횟수 한도에 걸린 경우). 마지막 응답의 상태를 돌려준다. */
async function put(path, body, { retryRateLimit = true } = {}) {
  for (let attempt = 0; attempt < 60; attempt++) {
    const response = await fetch(`${BASE}${path}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (response.status !== 429 || !retryRateLimit) return response.status;
    await sleep(1000);
  }
  return 429;
}

const tinyImage = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

function region(id, name, image = tinyImage) {
  return { id, name, x: 0, y: 0, width: 100, height: 100, imageWidth: 1, imageHeight: 1, mimeType: "image/png", image, elements: [] };
}

function dataURL(chars) {
  const prefix = "data:image/png;base64,";
  return prefix + "A".repeat(chars - prefix.length);
}

let elementSeq = 0;
/** 크기가 대략 chars인 선 요소. */
function bigElement(chars, extra = {}) {
  const id = `limit-${++elementSeq}`;
  // 화면이 받아도 그릴 수 있게 선의 점을 넣는다. 크기는 padding으로 채운다 (서버는 모르는 항목도 그대로 둔다).
  return {
    id,
    type: "line",
    version: 2,
    versionNonce: elementSeq,
    isDeleted: false,
    x: -2000 - elementSeq * 20,
    y: -2000,
    width: 10,
    height: 10,
    points: [
      [0, 0],
      [10, 10],
    ],
    padding: "x".repeat(chars),
    ...extra,
  };
}

/** 웹소켓을 열고 서버가 처음 보내는 것을 다 받을 때까지 기다린다. */
function openSocket(code) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${BASE.replace(/^http/, "ws")}/api/boards/${code}/ws`);
    const messages = [];
    ws.onerror = () => reject(new Error("웹소켓 연결 실패"));
    ws.onmessage = (event) => {
      if (typeof event.data !== "string" || event.data === "pong") return;
      const message = JSON.parse(event.data);
      messages.push(message);
      if (message.type === "ready") resolve({ ws, messages });
    };
  });
}

// ---- 1. 영역은 30개까지 (보드 전체 #all은 세지 않는다) ---------------------------
{
  const code = await newBoard();
  const statuses = [];
  for (let i = 1; i <= 31; i++) statuses.push(await put(`/api/boards/${code}/regions/r${i}`, region(`r${i}`, String(i))));
  check("이름 붙은 영역 30개는 받는다", statuses.slice(0, 30).every((status) => status === 200), statuses.slice(0, 30).join(","));
  check("31번째 영역은 받지 않는다 (409)", statuses[30] === 409, String(statuses[30]));
  check("영역이 30개여도 보드 전체(#all)는 받는다", (await put(`/api/boards/${code}/regions/all`, region("all", "all"))) === 200);
  check("있던 영역을 고쳐 올리는 것은 받는다", (await put(`/api/boards/${code}/regions/r3`, region("r3", "3"))) === 200);
}

// ---- 2. 이미지 파일은 100장까지 --------------------------------------------------
{
  const code = await newBoard();
  const statuses = [];
  for (let i = 1; i <= 101; i++) {
    statuses.push(await put(`/api/boards/${code}/files/f${i}`, { mimeType: "image/png", dataURL: dataURL(200) }));
  }
  check("이미지 파일 100장은 받는다", statuses.slice(0, 100).every((status) => status === 200), [...new Set(statuses.slice(0, 100))].join(","));
  check("101번째 이미지 파일은 받지 않는다 (409)", statuses[100] === 409, String(statuses[100]));
}

// ---- 3. 보드 전체는 25 MB까지 ----------------------------------------------------
{
  const code = await newBoard();
  const statuses = [];
  for (let i = 1; i <= 13; i++) {
    statuses.push(await put(`/api/boards/${code}/files/big${i}`, { mimeType: "image/png", dataURL: dataURL(1.85 * MB) }));
  }
  check("1.85 MB 이미지 13장(약 24 MB)은 받는다", statuses.every((status) => status === 200), [...new Set(statuses)].join(","));
  const over = await put(`/api/boards/${code}/regions/all`, region("all", "all", "A".repeat(1.6 * MB)));
  check("보드 전체가 25 MB를 넘게 되는 영역 이미지는 받지 않는다 (413)", over === 413, String(over));
  const small = await put(`/api/boards/${code}/regions/all`, region("all", "all"));
  check("작은 영역 이미지는 아직 받는다", small === 200, String(small));
  const { ws, messages } = await openSocket(code);
  const element = bigElement(0.99 * MB);
  ws.send(JSON.stringify({ type: "elements", elements: [element] }));
  await sleep(800);
  const rejected = messages.find((message) => message.type === "rejected");
  check("보드 전체가 25 MB를 넘게 되는 요소는 받지 않고 화면에 알린다", rejected?.reason === "full" && rejected.ids.includes(element.id));
  ws.close();
}

// ---- 4. 요소는 10 MB까지, 가득 차도 지우는 것은 받는다 ------------------------------
{
  const code = await newBoard();
  const { ws, messages } = await openSocket(code);
  const fill = [];
  for (let i = 0; i < 10; i++) fill.push(bigElement(0.98 * MB));
  for (const element of fill) ws.send(JSON.stringify({ type: "elements", elements: [element] }));
  await sleep(1500);
  const extra = bigElement(0.3 * MB);
  ws.send(JSON.stringify({ type: "elements", elements: [extra] }));
  await sleep(800);
  let stored = await serverElements(code);
  const rejected = messages.find((message) => message.type === "rejected");
  check("요소 9.8 MB까지는 저장한다", fill.every((element) => stored.some((item) => item.id === element.id)), `${stored.length}개`);
  check("요소가 10 MB를 넘게 되는 것은 저장하지 않고 알린다", rejected?.reason === "full" && !stored.some((item) => item.id === extra.id));
  // 지운 표시만 붙인 새 요소로 한도를 피해 가지 못한다: 지운 요소는 작게 줄여 저장한다.
  const sneaky = bigElement(0.9 * MB, { isDeleted: true });
  ws.send(JSON.stringify({ type: "elements", elements: [sneaky] }));
  await sleep(800);
  stored = await serverElements(code);
  const sneakyStored = stored.find((item) => item.id === sneaky.id);
  check("지운 표시를 붙인 큰 요소는 내용 없이 작게 줄여 저장한다", !sneakyStored || JSON.stringify(sneakyStored).length < 2_000, sneakyStored ? `${JSON.stringify(sneakyStored).length}자` : "저장 안 함");
  // 가득 찬 보드에서도 지우기는 받고, 지우면 자리가 난다. 화면이 보내는 것처럼 내용은 그대로 두고 표시만 바꾼다.
  ws.send(JSON.stringify({ type: "elements", elements: [{ ...fill[0], version: 3, isDeleted: true }] }));
  await sleep(800);
  ws.send(JSON.stringify({ type: "elements", elements: [extra] }));
  await sleep(800);
  stored = await serverElements(code);
  const deleted = stored.find((item) => item.id === fill[0].id);
  check("가득 찬 보드에서도 지우기는 받고, 지운 요소는 작게 남는다", deleted?.isDeleted === true && JSON.stringify(deleted).length < 2_000);
  check("지워서 자리가 나면 다시 받는다", stored.some((item) => item.id === extra.id));
  ws.close();
}

// ---- 5. 요소 묶음을 너무 자주 보내면 거절하고 다시 보내라고 알린다 ---------------------
{
  const code = await newBoard();
  const { ws, messages } = await openSocket(code);
  for (let i = 0; i < 360; i++) ws.send(JSON.stringify({ type: "elements", elements: [bigElement(10)] }));
  await sleep(2000);
  const rateRejected = messages.filter((message) => message.type === "rejected" && message.reason === "rate");
  check("요소 묶음을 1초 안에 360번 보내면 일부는 거절하고 알린다", rateRejected.length > 0 && rateRejected.length < 100, `${rateRejected.length}번 거절`);
  ws.close();
}

// ---- 6. 에이전트의 도구 호출도 너무 잦으면 거절한다 -----------------------------------
{
  const code = await newBoard();
  const results = [];
  for (let i = 0; i < 70; i++) results.push(await callTool("list_regions", { board: code }));
  const refused = results.filter((result) => result.isError && /Too many requests/.test(result.text));
  check("에이전트가 한 보드를 짧은 시간에 70번 부르면 일부는 거절한다", refused.length > 0 && refused.length <= 12, `${refused.length}번 거절`);
}

// ---- 7. 가득 찬 보드에 그리면 화면이 알린다 -------------------------------------------
await withBrowser(async (page, pageErrors) => {
  const code = await openNewBoard(page);
  const { ws } = await openSocket(code);
  // 요소 10 MB 한도에서 100자쯤 남게 채운다 (서버는 요소 JSON의 길이에 1을 더해 센다).
  // 화면은 받은 선을 다듬어 다시 보내기도 하는데, 그것도 늘어나는 변경이라 가득 찬 보드에서는 거절된다.
  let total = 0;
  for (let i = 0; i < 12; i++) {
    const probe = bigElement(0);
    const room = Math.min(0.999 * MB, 10 * MB - 100 - total) - JSON.stringify(probe).length - 1;
    if (room <= 0) break;
    const element = { ...probe, padding: "x".repeat(Math.floor(room)) };
    total += JSON.stringify(element).length + 1;
    ws.send(JSON.stringify({ type: "elements", elements: [element] }));
  }
  await sleep(1500);
  ws.close();
  await page.mouse.click(900, 700);
  await drag(page, "r", 300, 200, 500, 320);
  await page.keyboard.press("Escape");
  const shown = await page
    .waitForSelector(".expired-banner", { timeout: 8000 })
    .then(() => true)
    .catch(() => false);
  check("가득 찬 보드에서는 화면에 저장되지 않았다고 알린다", shown);
  await sleep(1000);
  const stored = await serverElements(code);
  check("가득 찬 보드에 새로 그린 사각형은 서버에 저장되지 않는다", !stored.some((element) => element.type === "rectangle"), `${stored.length}개`);

  // 화면에서 모두 골라 지우면 자리가 나서, 새로 그린 것이 저장된다.
  await page.click(".banner-close");
  await page.keyboard.press("v");
  await page.keyboard.down("Meta");
  await page.keyboard.press("a");
  await page.keyboard.up("Meta");
  await page.keyboard.press("Backspace");
  await sleep(1500);
  await drag(page, "o", 600, 250, 760, 380);
  await page.keyboard.press("Escape");
  await sleep(1500);
  const afterClear = await serverElements(code);
  check(
    "가득 찬 보드도 화면에서 지우면 새로 그린 것이 저장된다",
    afterClear.some((element) => element.type === "ellipse" && !element.isDeleted),
    `남은 요소 ${afterClear.filter((element) => !element.isDeleted).length}개`,
  );
  // 다시 열면 줄여 둔 지운 요소들을 받아도 화면이 멀쩡하다.
  await page.reload({ waitUntil: "domcontentloaded" });
  await waitForBoard(page);
  await sleep(1500);
  const unexpected = unexpectedErrors(pageErrors);
  check("브라우저 콘솔에 오류가 없다", unexpected.length === 0, unexpected.slice(0, 3).join(" | "));
});

finish();
