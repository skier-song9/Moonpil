# Pilgi

손으로 그린 것을 AI 에이전트와 바로 주고받는 보드. 무엇을 왜 만드는지는 [PRD.md](PRD.md)에 있다.

## 구조

- `src/` 화면. React와 Excalidraw로 만든 캔버스.
- `worker/` 서버. Cloudflare Worker와, 보드마다 하나씩 뜨는 Durable Object.
- `checks/` 확인용 스크립트.

## 로컬에서 실행

```
npm install
npm run dev
```

`http://127.0.0.1:8788`을 연다. 같은 네트워크의 iPad에서는 터미널에 찍힌 이 컴퓨터의 주소로 연다.

## 확인

```
npm run typecheck
node checks/browser-smoke.mjs
```

`browser-smoke.mjs`는 서버가 켜져 있어야 하고, 설치된 Chrome을 화면 없이 띄워 보드에 그리고 새로고침해 본다.
