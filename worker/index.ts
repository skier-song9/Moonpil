import { Board } from "./board";
import { Pair } from "./pair";
import { BOARD_CODE_PATTERN, PAIR_TTL_MS, formatPairCode, newBoardCode, newPairCode } from "./codes";
import { boardStub, pairStub, type Env } from "./env";
import { json } from "./http";
import { handleMcp } from "./mcp";

export { Board, Pair };

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;

    if (path === "/mcp") {
      return handleMcp(request, env);
    }

    if (path === "/api/boards") {
      if (request.method !== "POST") {
        return json({ error: "method_not_allowed" }, 405);
      }
      const code = newBoardCode();
      await boardStub(env, code).create();
      return json({ code }, 201);
    }

    const boardRoute = path.match(/^\/api\/boards\/([^/]+)(\/.*)?$/);
    if (boardRoute) {
      const code = boardRoute[1];
      // 형식이 틀린 코드는 보드 객체를 깨우지 않고 바로 돌려보낸다.
      if (!BOARD_CODE_PATTERN.test(code)) {
        return json({ error: "board_not_found" }, 404);
      }
      const rest = boardRoute[2] ?? "/";

      if (rest === "/pair") {
        if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
        return createPairCode(env, code);
      }

      const inner = new URL(request.url);
      inner.pathname = rest;
      return boardStub(env, code).fetch(new Request(inner, request));
    }

    if (path.startsWith("/api/")) {
      return json({ error: "not_found" }, 404);
    }

    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<Env>;

/** 보드 화면에 보여 줄 짧은 연결 코드를 만든다. */
async function createPairCode(env: Env, boardCode: string): Promise<Response> {
  if (!(await boardStub(env, boardCode).isCreated())) {
    return json({ error: "board_not_found" }, 404);
  }
  // 드물게 다른 보드가 쓰고 있는 코드가 나오면 다시 뽑는다.
  for (let attempt = 0; attempt < 5; attempt++) {
    const pairCode = newPairCode();
    if (await pairStub(env, pairCode).claim(boardCode, PAIR_TTL_MS)) {
      return json({ code: formatPairCode(pairCode), expiresAt: Date.now() + PAIR_TTL_MS }, 201);
    }
  }
  return json({ error: "pair_failed" }, 503);
}
