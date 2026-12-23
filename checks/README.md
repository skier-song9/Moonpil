# 확인 스크립트

고친 것이 제대로 도는지 보는 스크립트다. PR을 올리기 전에 모두 돌린다. 로컬 서버를 띄우는 방법과 돌릴 때 알아 둘 것은 [CONTRIBUTING.md](../CONTRIBUTING.md)에 있다. 명령은 저장소의 맨 위 폴더에서 돌린다.

## 돌리는 법

```
npm run typecheck
node checks/browser-smoke.mjs
node checks/site-meta.mjs
node checks/browser-regions.mjs
node checks/browser-panels.mjs
node checks/browser-guide.mjs
node checks/browser-open.mjs
node checks/browser-library.mjs
node checks/browser-theme.mjs
node checks/browser-wording.mjs
node checks/browser-erase-undo.mjs
node checks/quota-client.mjs
node checks/agent-scenario-a.mjs
node checks/agent-scenario-b.mjs
node checks/server-limits.mjs
```

보드 만료는 만료를 짧게 한 서버를 따로 띄워서 본다 (`BOARD_TTL_MS`는 확인용이고 배포에는 넣지 않는다).

```
npx wrangler dev --port 8790 --persist-to .wrangler/state-expiry --var BOARD_TTL_MS:20000
MOONPIL_URL=http://127.0.0.1:8790 node checks/browser-expiry.mjs
```

무료 한도를 다 쓴 날의 안내도 시험용 설정으로 본다. `QUOTA_TEST_FROM` 시각(밀리초) 뒤로는 보드 저장소 쓰기가 한도 초과처럼 실패한다(확인용이고 배포에는 넣지 않는다). 서버를 켠 뒤 1분 안에 돌린다.

```
FROM=$(( $(date +%s) * 1000 + 90000 ))
npx wrangler dev --port 8792 --persist-to .wrangler/state-quota --var QUOTA_TEST_FROM:$FROM
MOONPIL_URL=http://127.0.0.1:8792 MOONPIL_QUOTA_FROM=$FROM node checks/quota-server.mjs
```

쓰임을 세는 숫자(F18)도 만료를 짧게 한 서버로 본다. 숫자를 읽는 비밀 값을 확인용으로 넣는다.

```
npx wrangler dev --port 8794 --persist-to .wrangler/state-stats --var BOARD_TTL_MS:20000 --var STATS_TOKEN:check-token
MOONPIL_URL=http://127.0.0.1:8794 MOONPIL_STATS_TOKEN=check-token node checks/usage-counts.mjs
```

## 무엇을 보나

`browser-*.mjs`는 서버가 켜져 있어야 하고, 설치된 Chrome을 화면 없이 띄워서 쓴다.

- `browser-smoke.mjs` 첫 화면에 등록 명령과 사용법이 있고 글이 겹치거나 상자 밖으로 나가지 않는지, 보드에 그린 것이 서버에 남고 새로고침해도 그대로인지 본다. 가져다 쓴 것들의 라이선스 글(`/third-party-licenses.txt`)이 내려오는지도 본다.
- `site-meta.mjs` 첫 화면의 HTML에 제목, 설명, 링크 미리보기 태그가 있는지, `robots.txt`, `sitemap.xml`, `llms.txt`, 미리보기 이미지가 제 종류로 내려오는지 본다. 보드 주소의 응답과 보드 화면에 검색에서 빼는 표시(noindex)가 있는지도 본다.
- `webkit-toolbar.swift` Safari의 엔진(WebKit)에서 숫자 단축키로 도구를 바꾸면 툴바 아이콘이 따라 칠해지는지 본다. Chrome에서는 나지 않는 Safari 버그를 막아 둔 것을 지킨다. macOS에서만 돈다. 실행 방법은 파일 맨 위에 있다.
- `browser-regions.mjs` 영역을 만들고 이름을 바꾸면 영역별 이미지와 요소 목록이 서버에 올라오는지 본다.
- `browser-panels.mjs` 위쪽의 "에이전트 연결", "# 영역", 저장 상태 패널이 그 밖을 누르면 닫히고, 패널 안을 누를 때는 닫히지 않는지 본다.
- `browser-guide.mjs` 보드를 처음 열면 시작 가이드가 뜨고 짚은 버튼이나 "다음"으로 차례로 넘어가는지, "다시는 보지 않기"를 누르면 다시 뜨지 않는지, 가이드가 그리기를 막거나 열린 패널을 가리지 않는지 본다. 다른 확인들은 가이드를 꺼 두고 돈다(`checks/lib.mjs`의 `withBrowser`).
- `browser-open.mjs` 메뉴의 "열기"로 이미지를 넣으면 서버에 저장되고 영역 이미지에 들어가는지, 저장한 보드 파일이 열리는지 본다.
- `browser-library.mjs` 기본 묶음(`public/libraries`)이 처음부터 들어와 있는지, 공개 라이브러리 사이트에서 묶음을 추가하고 돌아오면 라이브러리에 들어가 남는지 본다. 이 확인만 바깥 사이트(libraries.excalidraw.com)에서 묶음 하나를 받아 온다.
- `browser-erase-undo.mjs` 지운 것이 다른 화면에서도 지워지는지, 연결이 끊겼다 다시 붙은 뒤 되돌리면 지운 획과 글이 원래대로 돌아오는지 본다.
- `quota-client.mjs` Worker 요청 한도를 다 썼을 때 Cloudflare가 돌려주는 429를 흉내 내어, 첫 화면, 보드 열기, 쓰는 중에 베타 안내가 뜨는지, 서버의 429(너무 잦은 요청)에는 뜨지 않는지 본다. 안내에 한도가 다시 채워지는 시각과 저장소로 가는 링크 둘이 있는지도 본다.
- `quota-server.mjs` 보드 저장소 한도를 다 썼을 때 서버가 알리고, 화면에 베타 안내가 뜨고, 저장된 것은 여전히 읽히고, 에이전트가 같은 안내를 받는지 본다.
- `usage-counts.mjs` 보드 셋(만들기만, 에이전트가 그리기만, 읽고 그리기)을 만들고 만료시킨 뒤, 쓰임을 세는 숫자가 만든 것 3, 만료 3, 연결 2, 왕복 1만큼 늘었는지 본다. 그리기만 한 보드가 왕복으로 세어지지 않는지, 살아 있는 보드가 결과에 들어가지 않는지, 비밀 값 없이는 숫자가 읽히지 않는지도 본다.
- `browser-expiry.mjs` 화면에 만료 시각이 보이는지, 쓰지 않고 두면 보드가 서버에서 지워지고 열어 둔 화면이 알리는지, 지워지기 전에 내보낸 파일로 새 보드에서 되살릴 수 있는지 본다.
- `server-limits.mjs` 보드의 크기 한도(보드 25 MB, 요소 10 MB, 이미지 100장, 영역 30개)와 요청 횟수 한도가 지켜지는지, 가득 차도 지우는 변경은 받는지, 가득 찼을 때 화면이 알리는지 본다. 같은 곳에서 보드를 1분에 20개 넘게 만들면 막히므로, 다른 확인을 막 돌렸다면 1분 쉬었다가 돌린다.
- `browser-theme.mjs` 밝은 테마와 어두운 테마에서 화면에 Excalidraw의 보라·파랑이 남아 있지 않은지 본다.
- `browser-wording.mjs` 한국어와 영어 화면의 메뉴, 창, 라이브러리 패널에 "Excalidraw"라는 글자가 보이지 않는지 본다. Excalidraw의 화면 문구에 든 이름은 빌드할 때 `vite.config.ts`의 `UI_NAMES`가 Moonpil로 바꾼다. 도움말의 "문제 제보하기"가 Moonpil의 이슈 작성 화면으로 가는지도 본다.
- `agent-scenario-b.mjs` 에이전트 자리에서 다이어그램 그리기, 서식 있는 도형과 도형을 잇는 화살표, 고치기와 지우기를 본다.
- `agent-scenario-a.mjs` 에이전트 자리에서 `/mcp`를 직접 불러, 보드 연결, 영역 읽기, 도형 그리기, 보드가 닫혀 있을 때의 동작을 본다.
