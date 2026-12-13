# Pilgi

손으로 그린 것을 AI 에이전트와 바로 주고받는 보드. 무엇을 왜 만드는지는 [PRD.md](PRD.md)에 있다.

## 구조

- `src/` 화면. React와 Excalidraw로 만든 캔버스.
- `worker/` 서버. Cloudflare Worker와, 보드마다 하나씩 뜨는 Durable Object.
- `worker/mcp.ts` 에이전트가 쓰는 MCP 서버(`/mcp`). 도구는 일곱 개다.
  - `connect_board`, `list_regions`, `read_region`: 보드에 연결하고 영역을 본다.
  - `drawing_guide`: 그리기 전에 한 번 읽는 안내문(`worker/guide.ts`).
  - `draw_shapes`: 도형, 화살표, 글자를 서식과 함께 그린다. `draw_diagram`: Mermaid로 다이어그램을 그린다. `edit_elements`: 있는 요소를 고치거나 지운다. 셋 다 끝나면 영역의 지금 모습을 이미지로 돌려준다.
- `worker/shapes.ts` 에이전트가 보낸 도형과 고치기 요청의 검사. `src/agentDraw.ts`, `src/agentDiagram.ts`, `src/agentEdit.ts`가 화면에서 실제로 그리고 고친다.
- `src/theme.css` 색. Pilgi의 초록 팔레트와, Excalidraw의 색을 그것으로 바꾸는 규칙. 설명은 `DESIGN.md`.
- `public/libraries/` 처음부터 가지고 시작하는 도형 묶음(`.excalidrawlib`). 이 폴더에 파일을 넣거나 빼면 기본 묶음이 바뀐다. 넣는 일은 `src/library.ts`가 한다.
- `checks/` 확인용 스크립트.

Excalidraw는 `package.json`에 버전을 고정해 두었다(0.18.1). 빌드할 때 `vite.config.ts`가 Excalidraw 코드 안의 색 몇 곳을 바꾸는데, 버전을 올려서 그 자리가 달라지면 빌드가 멈추고 무엇이 달라졌는지 알려 준다.

## 로컬에서 실행

```
npm install
npm run dev
```

`http://127.0.0.1:8788`을 연다. 같은 네트워크의 iPad에서는 터미널에 찍힌 이 컴퓨터의 주소로 연다.

## 에이전트 연결 (Claude Code)

처음 한 번, 에이전트에 Pilgi를 등록한다. 로컬 서버를 쓸 때의 주소다. `--scope user`를 붙여야 어느 프로젝트 폴더에서 연 대화에서도 쓸 수 있다.

```
claude mcp add --scope user --transport http pilgi http://127.0.0.1:8788/mcp
```

그다음부터는 보드 화면의 "에이전트 연결"을 눌러 나오는 문장을 새 Claude Code 대화에 붙여넣거나 입력한다. 연결한 뒤에는 `#1에서 고칠 곳을 빨간 원으로 표시해줘`처럼 `#영역이름`으로 말한다.

## 확인

```
npm run typecheck
node checks/browser-smoke.mjs
node checks/browser-regions.mjs
node checks/browser-open.mjs
node checks/browser-library.mjs
node checks/browser-theme.mjs
node checks/agent-scenario-a.mjs
node checks/agent-scenario-b.mjs
node checks/server-limits.mjs
```

보드 만료는 만료를 짧게 한 서버를 따로 띄워서 본다 (`BOARD_TTL_MS`는 확인용이고 배포에는 넣지 않는다).

```
npx wrangler dev --port 8790 --persist-to .wrangler/state-expiry --var BOARD_TTL_MS:20000
PILGI_URL=http://127.0.0.1:8790 node checks/browser-expiry.mjs
```

`browser-*.mjs`는 서버가 켜져 있어야 하고, 설치된 Chrome을 화면 없이 띄워서 쓴다.

- `browser-smoke.mjs` 보드에 그린 것이 서버에 남고 새로고침해도 그대로인지 본다.
- `webkit-toolbar.swift` Safari의 엔진(WebKit)에서 숫자 단축키로 도구를 바꾸면 툴바 아이콘이 따라 칠해지는지 본다. Chrome에서는 나지 않는 Safari 버그를 막아 둔 것을 지킨다. macOS에서만 돈다. 실행 방법은 파일 맨 위에 있다.
- `browser-regions.mjs` 영역을 만들고 이름을 바꾸면 영역별 이미지와 요소 목록이 서버에 올라오는지 본다.
- `browser-open.mjs` 메뉴의 "열기"로 이미지를 넣으면 서버에 저장되고 영역 이미지에 들어가는지, 저장한 보드 파일이 열리는지 본다.
- `browser-library.mjs` 기본 묶음(`public/libraries`)이 처음부터 들어와 있는지, 공개 라이브러리 사이트에서 묶음을 추가하고 돌아오면 라이브러리에 들어가 남는지 본다. 이 확인만 바깥 사이트(libraries.excalidraw.com)에서 묶음 하나를 받아 온다.
- `browser-expiry.mjs` 화면에 만료 시각이 보이는지, 쓰지 않고 두면 보드가 서버에서 지워지고 열어 둔 화면이 알리는지, 지워지기 전에 내보낸 파일로 새 보드에서 되살릴 수 있는지 본다.
- `server-limits.mjs` 보드의 크기 한도(보드 25 MB, 요소 10 MB, 이미지 100장, 영역 30개)와 요청 횟수 한도가 지켜지는지, 가득 차도 지우는 변경은 받는지, 가득 찼을 때 화면이 알리는지 본다. 같은 곳에서 보드를 1분에 20개 넘게 만들면 막히므로, 다른 확인을 막 돌렸다면 1분 쉬었다가 돌린다.
- `browser-theme.mjs` 밝은 테마와 어두운 테마에서 화면에 Excalidraw의 보라·파랑이 남아 있지 않은지 본다.
- `agent-scenario-b.mjs` 에이전트 자리에서 다이어그램 그리기, 서식 있는 도형과 도형을 잇는 화살표, 고치기와 지우기를 본다.
- `agent-scenario-a.mjs` 에이전트 자리에서 `/mcp`를 직접 불러, 보드 연결, 영역 읽기, 도형 그리기, 보드가 닫혀 있을 때의 동작을 본다.
