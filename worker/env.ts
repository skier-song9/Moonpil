import type { Board } from "./board";
import type { Pair } from "./pair";
import type { Stats } from "./stats";

export interface Env {
  BOARD: DurableObjectNamespace<Board>;
  PAIR: DurableObjectNamespace<Pair>;
  STATS: DurableObjectNamespace<Stats>;
  ASSETS: Fetcher;
  /**
   * 접속한 곳(IP)마다 요청 횟수를 제한한다 (F16). 보드 만들기와 에이전트 연결은 아무나 부를 수 있어서
   * 보드별 한도로는 막을 수 없다. 설정(wrangler.jsonc의 ratelimits)에 없으면 제한하지 않는다.
   */
  CREATE_LIMITER?: RateLimit;
  MCP_LIMITER?: RateLimit;
  /**
   * 쓰임을 세는 숫자(GET /api/stats)를 읽을 때 대는 비밀 값 (F18). 저장소에 넣지 않고 `wrangler secret put STATS_TOKEN`으로 둔다.
   * 없으면 그 주소는 없는 주소처럼 답한다. 숫자는 그때도 쌓인다.
   */
  STATS_TOKEN?: string;
  /** 확인용으로만 쓴다. 보드 만료 시간(밀리초)을 바꾼다. 배포에서는 넣지 않는다. */
  BOARD_TTL_MS?: string;
  /** 확인용으로만 쓴다. 이 시각(밀리초) 뒤로는 보드 저장소 쓰기가 무료 한도 초과처럼 실패한다. */
  QUOTA_TEST_FROM?: string;
}

export function boardStub(env: Env, code: string) {
  return env.BOARD.get(env.BOARD.idFromName(code));
}

export function pairStub(env: Env, code: string) {
  return env.PAIR.get(env.PAIR.idFromName(code));
}

/** 쓰임을 세는 객체는 서비스 전체에 하나다. */
export function statsStub(env: Env) {
  return env.STATS.get(env.STATS.idFromName("all"));
}
