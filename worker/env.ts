import type { Board } from "./board";
import type { Pair } from "./pair";

export interface Env {
  BOARD: DurableObjectNamespace<Board>;
  PAIR: DurableObjectNamespace<Pair>;
  ASSETS: Fetcher;
  /**
   * 접속한 곳(IP)마다 요청 횟수를 제한한다 (F16). 보드 만들기와 에이전트 연결은 아무나 부를 수 있어서
   * 보드별 한도로는 막을 수 없다. 설정(wrangler.jsonc의 ratelimits)에 없으면 제한하지 않는다.
   */
  CREATE_LIMITER?: RateLimit;
  MCP_LIMITER?: RateLimit;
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
