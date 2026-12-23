# Moonpil에 기여하기

고친 것은 PR을 올리기 전에 자기 컴퓨터에서 띄워서 확인한다. PR을 머지하는 사람도 머지하기 전에 같은 방법으로 직접 띄워서 본다. 이 문서는 그 방법이다.

- 브랜치, 커밋, PR을 쓰는 규칙은 [CLAUDE.md](CLAUDE.md)에 있다.
- 무엇을 왜 만드는지는 [PRD.md](PRD.md), 색은 [DESIGN.md](DESIGN.md)에 있다.

## 운영 서버로 시험하지 않는다

`moonpil.com`은 Cloudflare 무료 플랜의 하루 한도를 실제 사용자와 나눠 쓴다. 개발하면서 만드는 보드와 에이전트 요청이 그 한도를 쓰지 않도록, 시험은 모두 아래의 로컬 서버로 한다. 화면도 에이전트(MCP)도 로컬 서버 하나로 다 볼 수 있다.

## 구조

- `src/` 화면. React와 Excalidraw로 만든 캔버스.
- `worker/` 서버. Cloudflare Worker와, 보드마다 하나씩 뜨는 Durable Object.
- `worker/mcp.ts` 에이전트가 쓰는 MCP 서버(`/mcp`). 도구는 일곱 개다.
  - `connect_board`, `list_regions`, `read_region`: 보드에 연결하고 영역을 본다.
  - `drawing_guide`: 그리기 전에 한 번 읽는 안내문(`worker/guide.ts`).
  - `draw_shapes`: 도형, 화살표, 글자를 서식과 함께 그린다. `draw_diagram`: Mermaid로 다이어그램을 그린다. `edit_elements`: 있는 요소를 고치거나 지운다. 셋 다 끝나면 영역의 지금 모습을 이미지로 돌려준다.
- `worker/stats.ts` 쓰임을 세는 숫자(만든 보드, 연결된 보드, 왕복 보드). 날짜와 숫자만 남긴다. 읽는 주소는 `GET /api/stats`이고 비밀 값(`STATS_TOKEN`)이 있어야 열린다.
- `worker/shapes.ts` 에이전트가 보낸 도형과 고치기 요청의 검사. `src/agentDraw.ts`, `src/agentDiagram.ts`, `src/agentEdit.ts`가 화면에서 실제로 그리고 고친다.
- `src/theme.css` 색. Moonpil의 초록 팔레트와, Excalidraw의 색을 그것으로 바꾸는 규칙. 설명은 `DESIGN.md`.
- `public/libraries/` 처음부터 가지고 시작하는 도형 묶음(`.excalidrawlib`). 이 폴더에 파일을 넣거나 빼면 기본 묶음이 바뀐다. 넣는 일은 `src/library.ts`가 한다.
- `checks/` 확인용 스크립트. 설명은 [checks/README.md](checks/README.md)에 있다.
- `docs/images/` README에 넣는 그림. `brand/` 로고의 원본과 어두운 바탕용 판.

Excalidraw는 `package.json`에 버전을 고정해 두었다(0.18.1). 빌드할 때 `vite.config.ts`가 Excalidraw 코드 안의 색 몇 곳을 바꾸는데, 버전을 올려서 그 자리가 달라지면 빌드가 멈추고 무엇이 달라졌는지 알려 준다.

## 로컬 서버 띄우기

Node.js와 npm이 있으면 된다(운영 배포는 Node.js 26으로 빌드한다). Cloudflare 계정이나 로그인은 필요 없다.

```
npm install
npm run dev
```

`http://127.0.0.1:8788`을 연다. 같은 네트워크의 iPad에서는 터미널에 찍힌 이 컴퓨터의 주소로 연다.

- **아무것도 Cloudflare로 가지 않는다.** `npm run dev`는 Worker, 보드를 맡는 Durable Object, 요청 한도까지 이 컴퓨터에서 돌린다(`wrangler dev`). 보드의 내용은 `.wrangler/` 폴더에 쌓이고, 이 폴더를 지우면 모두 사라진다.
- **코드를 고치면** 저장할 때마다 화면은 다시 빌드되고 서버는 다시 뜬다. 브라우저를 새로고침하면 보인다.
- **`vite.config.ts`를 고쳤으면 서버를 껐다 켠다.** 켜 둔 빌드는 옛 설정으로 계속 돈다.

## 에이전트(MCP)를 로컬로 시험하기

로컬 서버의 `/mcp`가 곧 MCP 서버다. 두 가지 방법이 있다.

### 에이전트 없이

에이전트 자리에서 `/mcp`를 직접 부르는 확인 스크립트가 있다. 에이전트를 등록할 필요도, AI 사용료도 없다. MCP 도구를 고쳤으면 먼저 이것을 돌린다.

```
node checks/agent-scenario-a.mjs   # 보드 연결, 영역 읽기, 도형 그리기
node checks/agent-scenario-b.mjs   # 다이어그램, 서식, 고치기와 지우기
```

### 실제 에이전트로

로컬 서버를 **`moonpil-dev`라는 다른 이름으로** 등록한다. `moonpil`이라는 이름은 운영 주소(`https://moonpil.com/mcp`)에 쓰므로 겹치면 안 된다.

```
# Claude Code
claude mcp add --scope user --transport http moonpil-dev http://127.0.0.1:8788/mcp

# Codex
codex mcp add moonpil-dev --url http://127.0.0.1:8788/mcp
```

- 로컬 보드의 화면에 나오는 등록 명령은 이름이 `moonpil`로 적혀 있다. 그대로 붙여넣지 말고 위처럼 이름을 바꿔서 쓴다.
- 로컬 보드에서 "에이전트 연결"을 눌러 나온 코드는 로컬 서버에만 있다. 운영 쪽도 등록돼 있다면 어느 쪽인지 밝혀서 말한다. 예: `moonpil-dev로 Moonpil 보드 K7M2-QX4P에 연결해줘`
- 포트를 바꿔 띄웠으면 등록한 주소도 그 포트여야 한다.
- 다 썼으면 지운다: `claude mcp remove --scope user moonpil-dev`

에이전트가 쓰는 AI 사용료는 로컬이든 운영이든 각자의 에이전트 요금으로 나간다. Moonpil 쪽 비용(Cloudflare 한도)만 로컬에서는 들지 않는다.

## PR을 올리기 전에

1. **직접 본다.** 로컬 서버에서 고친 곳을 눌러 본다. 화면이 달라졌으면 스크린샷을 PR에 붙인다.
2. **타입 검사와 확인을 모두 돌린다.** 하나라도 실패하면 PR을 올리지 않는다. 명령과 각 확인이 보는 것은 [checks/README.md](checks/README.md)에 있다.
   ```
   npm run typecheck
   node checks/browser-smoke.mjs
   ...
   ```
3. **못 본 것은 못 봤다고 적는다.** iPad Safari의 펜 입력처럼 스크립트로 볼 수 없는 것이 있다. PR 본문의 "확인한 것"에 그대로 적는다.

확인 스크립트를 돌릴 때 알아 둘 것:

- **Chrome이 있어야 한다.** `browser-*.mjs`는 설치된 Chrome을 화면 없이 띄운다. macOS의 기본 자리가 아니면 `CHROME_PATH`로 알려 준다.
- **`webkit-toolbar.swift`는 macOS에서만 돈다.** 다른 운영체제에서는 건너뛰고, 건너뛰었다고 PR에 적는다.
- **`browser-library.mjs`만 바깥 사이트에 간다.** `libraries.excalidraw.com`에서 묶음 하나를 받아 온다.
- **`browser-expiry.mjs`와 `quota-server.mjs`는 서버를 따로 띄운다.** 방법은 [checks/README.md](checks/README.md)에 있다.
- **`MOONPIL_URL`을 운영 주소로 주지 않는다.** 확인이 보드를 만들어 운영 한도를 쓴다. 배포한 뒤의 확인은 관리자가 한다.

## PR을 머지하기 전에

머지하는 사람은 PR의 설명과 확인 결과만 믿지 않고 직접 띄워서 본다.

```
gh pr checkout <번호>
npm install
npm run dev
```

PR 본문의 "직접 봐야 할 것"을 따라 눌러 보고, 필요한 확인을 다시 돌린다. `main`으로 돌아온 뒤에는 서버를 껐다 켠다.

## 배포

`moonpil.com`에 올리는 일은 관리자가 한다. `main`에 머지된 커밋을 운영용 비공개 저장소의 GitHub Actions가 받아서 타입 검사, 빌드, 배포를 한다. 기여하는 사람이 배포할 일은 없다. 자기 Cloudflare 계정에 올려 보려면 `wrangler.jsonc`의 `routes`를 자기 도메인으로 바꾸고 `npm run deploy`를 쓴다.

## 라이선스

Moonpil은 AGPL-3.0-only다([LICENSE](LICENSE)). 올린 코드는 같은 라이선스로 공개된다. 밖에서 온 기여를 받는 조건(기여 동의)은 아직 정하지 않았다. 그래서 큰 변경은 PR을 만들기 전에 이슈로 먼저 이야기해 주기를 바란다.
