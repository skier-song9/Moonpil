// 검색과 링크 미리보기가 읽을 것이 있는가 (F33).
//
// 첫 화면의 HTML에 제목, 설명, 미리보기 태그가 있는지, robots.txt, sitemap.xml, llms.txt, 미리보기 이미지가
// 제 종류로 내려오는지 본다. 이 파일들이 없으면 서버는 첫 화면의 HTML을 대신 돌려주므로 종류까지 본다.
// 보드의 주소는 곧 열쇠이므로, 보드가 검색에 실리지 않게 하는 헤더와 태그도 본다.
//
// 먼저 서버를 켠다:  npm run dev
// 실행:              node checks/site-meta.mjs

import { BASE, checker, openNewBoard, unexpectedErrors, withBrowser } from "./lib.mjs";

const { check, finish } = checker();

const get = async (path) => {
  const response = await fetch(`${BASE}${path}`);
  return { status: response.status, type: response.headers.get("content-type") ?? "", robots: response.headers.get("x-robots-tag") ?? "", body: await response.text() };
};
const meta = (html, attribute, name) =>
  html.match(new RegExp(`<meta ${attribute}="${name}" content="([^"]*)"`))?.[1] ?? "";

const home = await get("/");
const title = home.body.match(/<title>([^<]*)<\/title>/)?.[1] ?? "";
check("첫 화면의 제목이 이름과 하는 일을 함께 말한다", title.startsWith("Moonpil") && title.length > 20, title);
const description = meta(home.body, "name", "description");
check("설명이 영어와 한국어로 있다", /agent/.test(description) && /에이전트/.test(description), description.slice(0, 40));
check("미리보기의 제목과 설명이 있다", meta(home.body, "property", "og:title") === title && meta(home.body, "property", "og:description") === description);
check("첫 화면은 검색에서 빼지 않는다", home.robots === "" && meta(home.body, "name", "robots") === "", home.robots);

const image = meta(home.body, "property", "og:image");
check("미리보기 이미지의 주소가 절대 주소다", /^https:\/\/[^/]+\/og\.png$/.test(image), image);
const og = await fetch(`${BASE}/og.png`);
check("미리보기 이미지가 PNG로 내려온다", og.status === 200 && og.headers.get("content-type") === "image/png", og.headers.get("content-type") ?? "");

const robots = await get("/robots.txt");
check(
  "robots.txt가 글로 내려오고, API와 /mcp를 막고, sitemap을 알려 준다",
  robots.type.startsWith("text/plain") && robots.body.includes("Disallow: /api/") && robots.body.includes("Disallow: /mcp") && /^Sitemap: https:\/\/\S+\/sitemap\.xml$/m.test(robots.body),
  robots.type,
);
check("robots.txt가 보드를 막지 않는다 (막으면 로봇이 noindex 헤더를 보지 못한다)", !/Disallow: \/b/.test(robots.body));

const sitemap = await get("/sitemap.xml");
check("sitemap.xml이 XML로 내려오고 첫 화면이 들어 있다", /xml/.test(sitemap.type) && /<loc>https:\/\/[^/<]+\/<\/loc>/.test(sitemap.body), sitemap.type);

const llms = await get("/llms.txt");
check(
  "llms.txt가 글로 내려오고 등록 명령과 도구 이름이 있다",
  llms.type.startsWith("text/plain") && llms.body.startsWith("# Moonpil") && llms.body.includes("claude mcp add") && llms.body.includes("read_region"),
  llms.type,
);

// 보드 주소로는 첫 화면과 같은 HTML이 내려온다. 검색에서 빼는 것은 헤더와, 화면이 붙이는 태그다.
const board = await get("/b/abcdefghijklmnopqrstuvwx");
check("보드 주소의 응답에 검색에서 빼는 헤더가 있다", /noindex/.test(board.robots), board.robots);

await withBrowser(async (page, pageErrors) => {
  await openNewBoard(page);
  const seen = await page.evaluate(() => ({
    title: document.title,
    robots: document.querySelector('meta[name="robots"]')?.content ?? "",
  }));
  check("보드의 탭 이름은 짧게 Moonpil이다", seen.title === "Moonpil", seen.title);
  check("보드 화면에 검색에서 빼는 태그가 있다", /noindex/.test(seen.robots), seen.robots);
  const errors = unexpectedErrors(pageErrors);
  check("화면 오류가 없다", errors.length === 0, errors.join(" / "));
});

finish();
