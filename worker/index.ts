import { Board } from "./board";
import { Pair } from "./pair";
import { Stats } from "./stats";
import { BOARD_CODE_PATTERN, PAIR_TTL_MS, formatPairCode, newBoardCode, newPairCode } from "./codes";
import { boardStub, pairStub, statsStub, type Env } from "./env";
import { json } from "./http";
import { handleMcp } from "./mcp";
import { isQuotaError, quotaResponse } from "./quota";

export { Board, Pair, Stats };

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    try {
      return await route(request, env);
    } catch (error) {
      // 무료 한도를 다 써서 보드 저장소에 쓰지 못했다. 화면이 알아보고 안내할 수 있게 표시해서 돌려준다.
      if (isQuotaError(error)) return quotaResponse();
      throw error;
    }
  },
} satisfies ExportedHandler<Env>;

async function route(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname;

  if (path === "/mcp") {
    if (!(await allowed(env.MCP_LIMITER, request))) return json({ error: "rate_limited" }, 429);
    return handleMcp(request, env);
  }

  if (path === "/api/boards") {
    if (request.method !== "POST") {
      return json({ error: "method_not_allowed" }, 405);
    }
    if (!(await allowed(env.CREATE_LIMITER, request))) return json({ error: "rate_limited" }, 429);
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
      if (!(await allowed(env.CREATE_LIMITER, request))) return json({ error: "rate_limited" }, 429);
      return createPairCode(env, code);
    }

    const inner = new URL(request.url);
    inner.pathname = rest;
    return boardStub(env, code).fetch(new Request(inner, request));
  }

  if (path === "/api/stats") return readStats(request, env);

  if (path.startsWith("/api/")) {
    return json({ error: "not_found" }, 404);
  }

  return env.ASSETS.fetch(request);
}

/** 이 요청을 보낸 곳이 한도 안에 있는가. 한도를 설정하지 않았으면 언제나 그렇다. */
async function allowed(limiter: RateLimit | undefined, request: Request): Promise<boolean> {
  if (!limiter) return true;
  const key = request.headers.get("CF-Connecting-IP") ?? "local";
  try {
    return (await limiter.limit({ key })).success;
  } catch {
    // 제한 기능이 잠시 답하지 않으면 막지 않는다.
    return true;
  }
}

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

/**
 * 쓰임을 세는 숫자를 돌려준다 (F18). 서비스를 돌리는 사람만 읽는다.
 * 비밀 값(STATS_TOKEN)이 없거나 틀리면, 이 주소가 있다는 것도 알리지 않고 없는 주소처럼 답한다.
 */
async function readStats(request: Request, env: Env): Promise<Response> {
  const given = request.headers.get("Authorization")?.match(/^Bearer (.+)$/)?.[1];
  if (request.method !== "GET" || !env.STATS_TOKEN || !given || !sameSecret(given, env.STATS_TOKEN)) {
    return json({ error: "not_found" }, 404);
  }
  const days = Number(new URL(request.url).searchParams.get("days") ?? 30);
  return json({ days: await statsStub(env).list(days) });
}

/** 걸린 시간으로 값을 짐작할 수 없게 견준다. */
function sameSecret(given: string, expected: string): boolean {
  const a = new TextEncoder().encode(given);
  const b = new TextEncoder().encode(expected);
  return a.byteLength === b.byteLength && crypto.subtle.timingSafeEqual(a, b);
}
