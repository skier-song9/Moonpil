import type { Board } from "./board";
import type { Pair } from "./pair";

export interface Env {
  BOARD: DurableObjectNamespace<Board>;
  PAIR: DurableObjectNamespace<Pair>;
  ASSETS: Fetcher;
}

export function boardStub(env: Env, code: string) {
  return env.BOARD.get(env.BOARD.idFromName(code));
}

export function pairStub(env: Env, code: string) {
  return env.PAIR.get(env.PAIR.idFromName(code));
}
