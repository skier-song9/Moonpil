import type { Board } from "./board";
import type { Pair } from "./pair";

export interface Env {
  BOARD: DurableObjectNamespace<Board>;
  PAIR: DurableObjectNamespace<Pair>;
  ASSETS: Fetcher;
  /** 확인용으로만 쓴다. 보드 만료 시간(밀리초)을 바꾼다. 배포에서는 넣지 않는다. */
  BOARD_TTL_MS?: string;
}

export function boardStub(env: Env, code: string) {
  return env.BOARD.get(env.BOARD.idFromName(code));
}

export function pairStub(env: Env, code: string) {
  return env.PAIR.get(env.PAIR.idFromName(code));
}
