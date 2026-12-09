import { Board } from "./board";
import { json } from "./http";

export { Board };

export interface Env {
  BOARD: DurableObjectNamespace<Board>;
  ASSETS: Fetcher;
}

// 헷갈리는 글자(0/o, 1/l/i)를 뺀 31자. 24자리면 약 119비트라 추측할 수 없다.
const CODE_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";
const CODE_LENGTH = 24;
export const BOARD_CODE_PATTERN = /^[a-hjkmnp-z2-9]{24}$/;

function newBoardCode(): string {
  let code = "";
  while (code.length < CODE_LENGTH) {
    const bytes = crypto.getRandomValues(new Uint8Array(CODE_LENGTH));
    for (const byte of bytes) {
      // 31의 배수 구간(0~247)만 써서 글자마다 확률이 같게 한다.
      if (byte < 248 && code.length < CODE_LENGTH) {
        code += CODE_ALPHABET[byte % CODE_ALPHABET.length];
      }
    }
  }
  return code;
}

function boardStub(env: Env, code: string) {
  return env.BOARD.get(env.BOARD.idFromName(code));
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;

    if (path === "/api/boards") {
      if (request.method !== "POST") {
        return json({ error: "method_not_allowed" }, 405);
      }
      const code = newBoardCode();
      const created = await boardStub(env, code).fetch("https://board/init", { method: "POST" });
      if (!created.ok) {
        return json({ error: "create_failed" }, 500);
      }
      return json({ code }, 201);
    }

    const boardRoute = path.match(/^\/api\/boards\/([^/]+)(\/.*)?$/);
    if (boardRoute) {
      const code = boardRoute[1];
      // 형식이 틀린 코드는 보드 객체를 깨우지 않고 바로 돌려보낸다.
      if (!BOARD_CODE_PATTERN.test(code)) {
        return json({ error: "board_not_found" }, 404);
      }
      const inner = new URL(request.url);
      inner.pathname = boardRoute[2] ?? "/";
      // 보드는 /init으로만 만들어지고, /init은 위의 POST /api/boards만 부른다.
      if (inner.pathname === "/init") {
        return json({ error: "not_found" }, 404);
      }
      return boardStub(env, code).fetch(new Request(inner, request));
    }

    if (path.startsWith("/api/")) {
      return json({ error: "not_found" }, 404);
    }

    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<Env>;
