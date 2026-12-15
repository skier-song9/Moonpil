# Moonpil

손으로 그린 것을 AI 에이전트와 바로 주고받는 보드. 무엇을 왜 만드는지는 [PRD.md](PRD.md)에 있다.

## 구조

- `src/` 화면. React와 Excalidraw로 만든 캔버스.
- `worker/` 서버. Cloudflare Worker와, 보드마다 하나씩 뜨는 Durable Object.
- `worker/mcp.ts` 에이전트가 쓰는 MCP 서버(`/mcp`). 도구는 일곱 개다.
  - `connect_board`, `list_regions`, `read_region`: 보드에 연결하고 영역을 본다.
  - `drawing_guide`: 그리기 전에 한 번 읽는 안내문(`worker/guide.ts`).
  - `draw_shapes`: 도형, 화살표, 글자를 서식과 함께 그린다. `draw_diagram`: Mermaid로 다이어그램을 그린다. `edit_elements`: 있는 요소를 고치거나 지운다. 셋 다 끝나면 영역의 지금 모습을 이미지로 돌려준다.
- `worker/shapes.ts` 에이전트가 보낸 도형과 고치기 요청의 검사. `src/agentDraw.ts`, `src/agentDiagram.ts`, `src/agentEdit.ts`가 화면에서 실제로 그리고 고친다.
- `src/theme.css` 색. Moonpil의 초록 팔레트와, Excalidraw의 색을 그것으로 바꾸는 규칙. 설명은 `DESIGN.md`.
- `public/libraries/` 처음부터 가지고 시작하는 도형 묶음(`.excalidrawlib`). 이 폴더에 파일을 넣거나 빼면 기본 묶음이 바뀐다. 넣는 일은 `src/library.ts`가 한다.
- `checks/` 확인용 스크립트.
- `CONTRIBUTING.md` 고친 것을 로컬에서 띄워 확인하는 방법. 에이전트(MCP)를 로컬로 시험하는 방법도 여기에 있다.
- `LICENSE`, `THIRD-PARTY-NOTICES.md` Moonpil의 라이선스와, 가져다 쓴 것들의 라이선스. 아래 "라이선스"에 있다.

Excalidraw는 `package.json`에 버전을 고정해 두었다(0.18.1). 빌드할 때 `vite.config.ts`가 Excalidraw 코드 안의 색 몇 곳을 바꾸는데, 버전을 올려서 그 자리가 달라지면 빌드가 멈추고 무엇이 달라졌는지 알려 준다.

## 로컬에서 실행

```
npm install
npm run dev
```

`http://127.0.0.1:8788`을 연다. 같은 네트워크의 iPad에서는 터미널에 찍힌 이 컴퓨터의 주소로 연다.

로컬 서버는 Cloudflare에 아무것도 보내지 않고, Cloudflare 계정 없이 돈다. 고친 것을 확인하는 방법과 에이전트를 로컬로 시험하는 방법은 [CONTRIBUTING.md](CONTRIBUTING.md)에 있다.

## 에이전트 연결 (Claude Code)

처음 한 번, 에이전트에 Moonpil을 등록한다. `--scope user`를 붙여야 어느 프로젝트 폴더에서 연 대화에서도 쓸 수 있다.

```
claude mcp add --scope user --transport http moonpil https://moonpil.com/mcp
```

그다음부터는 보드 화면의 "에이전트 연결"을 눌러 나오는 문장을 새 Claude Code 대화에 붙여넣거나 입력한다. 연결한 뒤에는 `#1에서 고칠 곳을 빨간 원으로 표시해줘`처럼 `#영역이름`으로 말한다.

로컬 서버는 `moonpil-dev`라는 다른 이름으로 등록한다. 이름이 같으면 운영 주소의 등록과 겹친다([CONTRIBUTING.md](CONTRIBUTING.md)).

```
claude mcp add --scope user --transport http moonpil-dev http://127.0.0.1:8788/mcp
```

## 배포 (Cloudflare)

`moonpil.com`에 올리는 일은 운영용 비공개 저장소의 GitHub Actions가 한다. `main`의 커밋을 받아 타입 검사, 빌드, `wrangler deploy`를 차례로 하고, 첫 화면이 가리키는 스크립트가 내려오는지까지 본다. 아래는 그 배포가 무엇을 하는지와, 자기 Cloudflare 계정에 직접 올려 볼 때의 방법이다. 직접 올릴 때는 `wrangler.jsonc`의 `routes`를 자기 도메인으로 바꾼다.

무료 플랜 계정 하나에 화면, Worker, Durable Object가 모두 올라간다(PRD D6). 서비스 주소는 `https://moonpil.com`이고, `wrangler.jsonc`의 `routes`가 이 도메인을 Worker에 붙인다. 그래서 `moonpil.com`이 있는 Cloudflare 계정에 배포해야 한다. 처음 한 번 그 계정으로 로그인한다.

```
npx wrangler auth create moonpil
npx wrangler auth activate moonpil .
npm run deploy
```

`auth create`는 브라우저를 열어 승인을 받고 `moonpil`이라는 이름의 로그인을 따로 만든다. 이미 있는 다른 계정의 로그인(`default`)은 그대로 남는다. `auth activate`는 이 폴더에서 그 로그인을 쓰게 한다. Cloudflare 계정이 하나뿐이면 `npx wrangler login`만 해도 된다. 새로 만든 계정은 대시보드의 Workers & Pages를 한 번 열어야 배포를 받는다(열지 않으면 "You need a workers.dev subdomain"으로 거절된다).

`npm run deploy`는 타입 검사와 빌드를 한 뒤 `wrangler deploy`를 부른다. 끝나면 `https://moonpil.com`에서 열린다. DNS 레코드와 인증서는 Cloudflare가 만들고, 처음에는 인증서가 나올 때까지 몇 분 걸릴 수 있다. `workers.dev` 주소는 열지 않는다(`workers_dev: false`). 배포 전에 무엇이 올라가는지만 보려면 `npm run build && npx wrangler deploy --dry-run`을 쓴다.

배포한 뒤에 볼 것 (로컬에서는 확인할 수 없는 것들이다):

1. **요청 한도 설정이 무료 플랜에서 되는가.** `wrangler.jsonc`의 `ratelimits`(접속한 곳마다의 한도, F16)가 무료 플랜에서 되는지 문서에 없다. 배포가 이것 때문에 실패하면 그 항목을 빼고 다시 배포한다. 코드는 설정이 없으면 제한하지 않고 돈다.
2. **에이전트 등록.** 배포한 주소로 등록한다. 첫 화면의 "쓰는 법"에 그 주소의 명령이 나온다. 로컬 서버는 `moonpil-dev`라는 다른 이름으로 등록해 둔다.
   ```
   claude mcp add --scope user --transport http moonpil https://moonpil.com/mcp
   ```
3. **확인 스크립트.** 배포한 주소를 `MOONPIL_URL`로 주고 `browser-smoke`, `browser-regions`, `browser-open`, `agent-scenario-a`, `agent-scenario-b`를 돌린다. 만든 보드는 24시간 뒤 지워지지만 그동안 무료 한도를 쓴다. `server-limits`(보드에 60 MB쯤 올린다)와 `browser-expiry`(짧은 만료가 필요하다)는 배포한 곳에서 돌리지 않는다.
   ```
   MOONPIL_URL=https://moonpil.com node checks/browser-smoke.mjs
   ```
4. **iPad와 Mac으로 시나리오 A, B.** 보드는 iPad Safari에서 펜으로, Claude Code는 Mac에서. PRD §11의 6단계가 끝나는 기준이다.
5. **CPU 시간.** 무료 플랜의 Worker는 요청 하나에 CPU 10 ms까지다. 영역 이미지를 돌려주는 MCP 요청이 가장 무겁다(Mac에서 잰 직렬화는 1 ms 안팎). Cloudflare 대시보드의 Workers → moonpil → Metrics에서 CPU 시간과 오류를 본다. Durable Object는 문서상 요청 하나에 30초까지다.
6. **만료.** 보드 하나를 만들어 두고 다음 날(25시간 뒤) 그 주소를 연다. "만료된 보드"가 나오면 알람이 돈 것이다.
7. **사용량.** 대시보드의 Durable Objects 사용량에서 하루 쓰기 행(10만), 요청(10만)을 며칠 본다(PRD §10의 4번).

## 확인

```
npm run typecheck
node checks/browser-smoke.mjs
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

`browser-*.mjs`는 서버가 켜져 있어야 하고, 설치된 Chrome을 화면 없이 띄워서 쓴다.

- `browser-smoke.mjs` 첫 화면에 등록 명령과 사용법이 있는지, 보드에 그린 것이 서버에 남고 새로고침해도 그대로인지 본다. 가져다 쓴 것들의 라이선스 글(`/third-party-licenses.txt`)이 내려오는지도 본다.
- `webkit-toolbar.swift` Safari의 엔진(WebKit)에서 숫자 단축키로 도구를 바꾸면 툴바 아이콘이 따라 칠해지는지 본다. Chrome에서는 나지 않는 Safari 버그를 막아 둔 것을 지킨다. macOS에서만 돈다. 실행 방법은 파일 맨 위에 있다.
- `browser-regions.mjs` 영역을 만들고 이름을 바꾸면 영역별 이미지와 요소 목록이 서버에 올라오는지 본다.
- `browser-panels.mjs` 위쪽의 "에이전트 연결", "# 영역", 저장 상태 패널이 그 밖을 누르면 닫히고, 패널 안을 누를 때는 닫히지 않는지 본다.
- `browser-guide.mjs` 보드를 처음 열면 시작 가이드가 뜨고 짚은 버튼이나 "다음"으로 차례로 넘어가는지, "다시는 보지 않기"를 누르면 다시 뜨지 않는지, 가이드가 그리기를 막거나 열린 패널을 가리지 않는지 본다. 다른 확인들은 가이드를 꺼 두고 돈다(`checks/lib.mjs`의 `withBrowser`).
- `browser-open.mjs` 메뉴의 "열기"로 이미지를 넣으면 서버에 저장되고 영역 이미지에 들어가는지, 저장한 보드 파일이 열리는지 본다.
- `browser-library.mjs` 기본 묶음(`public/libraries`)이 처음부터 들어와 있는지, 공개 라이브러리 사이트에서 묶음을 추가하고 돌아오면 라이브러리에 들어가 남는지 본다. 이 확인만 바깥 사이트(libraries.excalidraw.com)에서 묶음 하나를 받아 온다.
- `browser-erase-undo.mjs` 지운 것이 다른 화면에서도 지워지는지, 연결이 끊겼다 다시 붙은 뒤 되돌리면 지운 획과 글이 원래대로 돌아오는지 본다.
- `quota-client.mjs` Worker 요청 한도를 다 썼을 때 Cloudflare가 돌려주는 429를 흉내 내어, 첫 화면, 보드 열기, 쓰는 중에 베타 안내가 뜨는지, 서버의 429(너무 잦은 요청)에는 뜨지 않는지 본다.
- `quota-server.mjs` 보드 저장소 한도를 다 썼을 때 서버가 알리고, 화면에 베타 안내가 뜨고, 저장된 것은 여전히 읽히고, 에이전트가 같은 안내를 받는지 본다.
- `browser-expiry.mjs` 화면에 만료 시각이 보이는지, 쓰지 않고 두면 보드가 서버에서 지워지고 열어 둔 화면이 알리는지, 지워지기 전에 내보낸 파일로 새 보드에서 되살릴 수 있는지 본다.
- `server-limits.mjs` 보드의 크기 한도(보드 25 MB, 요소 10 MB, 이미지 100장, 영역 30개)와 요청 횟수 한도가 지켜지는지, 가득 차도 지우는 변경은 받는지, 가득 찼을 때 화면이 알리는지 본다. 같은 곳에서 보드를 1분에 20개 넘게 만들면 막히므로, 다른 확인을 막 돌렸다면 1분 쉬었다가 돌린다.
- `browser-theme.mjs` 밝은 테마와 어두운 테마에서 화면에 Excalidraw의 보라·파랑이 남아 있지 않은지 본다.
- `browser-wording.mjs` 한국어와 영어 화면의 메뉴, 창, 라이브러리 패널에 "Excalidraw"라는 글자가 보이지 않는지 본다. Excalidraw의 화면 문구에 든 이름은 빌드할 때 `vite.config.ts`의 `UI_NAMES`가 Moonpil로 바꾼다. 도움말의 "문제 제보하기"가 Moonpil의 이슈 작성 화면으로 가는지도 본다.
- `agent-scenario-b.mjs` 에이전트 자리에서 다이어그램 그리기, 서식 있는 도형과 도형을 잇는 화살표, 고치기와 지우기를 본다.
- `agent-scenario-a.mjs` 에이전트 자리에서 `/mcp`를 직접 불러, 보드 연결, 영역 읽기, 도형 그리기, 보드가 닫혀 있을 때의 동작을 본다.

## 라이선스

Copyright (C) 2026 Paul Song

Moonpil의 코드는 GNU Affero General Public License 3판(AGPL-3.0-only)으로 공개한다. 전문은 [LICENSE](LICENSE)에 있다. 누구나 쓰고 고치고 다시 나눠 줄 수 있고, 돈을 받고 서비스해도 된다. 조건은 둘이다. 저작권 표시를 지우지 않는다. 고친 것을 나눠 주거나 네트워크 서비스로 돌리면, 받는 사람과 그 서비스를 쓰는 사람에게 고친 소스 전체를 같은 라이선스로 내준다.

- **이름과 그림은 들어가지 않는다.** "Moonpil"과 "문필"이라는 이름, 마스코트 문오(MoonO), 로고 파일(`brand/`, `public/logo.png`, `public/favicon.png`, `public/apple-touch-icon.png`)은 이 라이선스로 풀지 않는다. 고친 판을 내놓을 때는 다른 이름과 그림을 쓴다.
- **가져다 쓴 것은 저마다의 라이선스를 따른다.** 캔버스인 Excalidraw(MIT), 기본 도형 묶음, 글꼴이 그렇다. 목록과 글은 [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md)에 있다. 빌드하면 나머지 npm 패키지의 것까지 모아 `/third-party-licenses.txt`로 내려준다(`npm run licenses`).
