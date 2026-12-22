// 쓰임을 세는 숫자가 맞게 쌓이는가 (F18, D15).
//
// 보드 셋을 만든다. 하나는 만들기만 하고, 하나는 에이전트가 그리기만 하고, 하나는 읽고 그린다.
// 셋이 만료된 뒤의 숫자가 만든 것 3, 만료 3, 연결 2, 왕복 1만큼 늘었는지 본다.
// 그리기만 한 보드가 왕복으로 세어지지 않는지가 핵심이다(그린 뒤 서버가 결과를 보여 주려고 영역을 읽는다).
// 숫자는 비밀 값을 대야 읽히고, 살아 있는 보드는 결과에 들어가지 않는다.
//
// 만료를 짧게 하고 비밀 값을 넣은 서버를 따로 띄운다(둘 다 확인용이다):
//   npx wrangler dev --port 8794 --persist-to .wrangler/state-stats --var BOARD_TTL_MS:20000 --var STATS_TOKEN:check-token
// 실행:
//   MOONPIL_URL=http://127.0.0.1:8794 MOONPIL_STATS_TOKEN=check-token node checks/usage-counts.mjs

import { BASE, callTool, checker, openNewBoard, sleep, unexpectedErrors, withBrowser } from "./lib.mjs";

const { check, finish } = checker();
const TOKEN = process.env.MOONPIL_STATS_TOKEN;
if (!TOKEN) {
  console.log("MOONPIL_STATS_TOKEN이 없다. 파일 맨 위의 실행 방법을 본다.");
  process.exit(1);
}

const stats = (token) => fetch(`${BASE}/api/stats`, token ? { headers: { Authorization: `Bearer ${token}` } } : undefined);
/** 날짜가 바뀌는 때에 돌려도 되게 모든 날을 더한다. */
async function totals() {
  const { days } = await (await stats(TOKEN)).json();
  const sum = (key) => days.reduce((total, day) => total + day[key], 0);
  return { created: sum("created"), expired: sum("expired"), pending: sum("pending"), connected: sum("connected"), roundTrip: sum("roundTrip"), days };
}
const grew = (before, after) =>
  ["created", "expired", "connected", "roundTrip"].map((key) => after[key] - before[key]).join(",");

const none = await stats();
const wrong = await stats("wrong-token");
check("비밀 값이 없거나 틀리면 없는 주소처럼 답한다", none.status === 404 && wrong.status === 404, `${none.status}, ${wrong.status}`);
const allowed = await stats(TOKEN);
check("비밀 값이 맞으면 숫자를 준다", allowed.status === 200, `${allowed.status}`);
const before = await totals();

const SQUARE = [{ type: "rectangle", x: 40, y: 40, width: 120, height: 60, text: "ok" }];

await withBrowser(async (page, pageErrors) => {
  // 1. 만들기만 한 보드.
  const created = await fetch(`${BASE}/api/boards`, { method: "POST" });
  check("보드를 만든다", created.status === 201);

  // 2. 에이전트가 그리기만 한 보드. 화면이 열려 있어서 실제로 그려진다.
  const drawOnly = await openNewBoard(page);
  await callTool("connect_board", { code: drawOnly });
  const drawnOnly = await callTool("draw_shapes", { board: drawOnly, region: "all", shapes: SQUARE });
  check("그리기만 한 보드: 그려지고, 그린 뒤의 모습이 이미지로 돌아온다", !drawnOnly.isError && drawnOnly.images.length === 1, drawnOnly.text.slice(0, 80));

  // 3. 읽고 그린 보드.
  const roundTrip = await openNewBoard(page);
  await callTool("connect_board", { code: roundTrip });
  const read = await callTool("read_region", { board: roundTrip, region: "all" });
  const drawn = await callTool("draw_shapes", { board: roundTrip, region: "all", shapes: SQUARE });
  check("읽고 그린 보드: 읽기와 그리기가 모두 된다", !read.isError && !drawn.isError, `${read.text.slice(0, 40)} / ${drawn.text.slice(0, 40)}`);

  const alive = await totals();
  check("만든 보드는 바로 세어지고, 살아 있는 동안에는 결과에 들어가지 않는다", grew(before, alive) === "3,0,0,0", grew(before, alive));
  check("살아 있는 보드는 진행 중으로 따로 보인다", alive.pending - before.pending === 3, `${alive.pending - before.pending}`);

  const errors = unexpectedErrors(pageErrors);
  check("화면 오류가 없다", errors.length === 0, errors.join(" / "));
  // 화면을 닫아 더는 보드를 쓰지 않게 한다.
  await page.goto("about:blank");
});

// 셋이 모두 만료될 때까지 기다린다.
let after = await totals();
for (let waited = 0; waited < 120 && after.expired - before.expired < 3; waited += 3) {
  await sleep(3000);
  after = await totals();
}
check("만료된 뒤: 만든 것 3, 만료 3, 연결 2, 왕복 1 (그리기만 한 보드는 왕복이 아니다)", grew(before, after) === "3,3,2,1", grew(before, after));
check("진행 중이던 보드가 남지 않는다", after.pending === before.pending, `${after.pending - before.pending}`);
const today = after.days[0];
check(
  "남기는 것은 날짜와 숫자뿐이다",
  /^\d{4}-\d{2}-\d{2}$/.test(today.day) && Object.keys(today).sort().join(",") === "connected,created,day,expired,pending,roundTrip",
  Object.keys(today).join(","),
);

finish();
