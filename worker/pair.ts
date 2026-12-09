import { DurableObject } from "cloudflare:workers";
import type { Env } from "./env";

interface Pairing {
  board: string;
  expiresAt: number;
}

/**
 * 짧은 연결 코드 하나 = Durable Object 하나.
 * 보드 화면에 잠깐 보여 주는 코드로, 에이전트가 이것을 실제 보드 코드로 바꿔 간다.
 * 보드가 iPad에, 에이전트가 Mac에 있어서 긴 코드를 옮길 수 없을 때 쓴다.
 */
export class Pair extends DurableObject<Env> {
  /** 이 짧은 코드를 보드에 묶는다. 다른 보드가 아직 쓰고 있으면 false. */
  async claim(board: string, ttlMs: number): Promise<boolean> {
    const current = await this.ctx.storage.get<Pairing>("pairing");
    const now = Date.now();
    if (current && current.expiresAt > now && current.board !== board) return false;
    const expiresAt = now + ttlMs;
    await this.ctx.storage.put<Pairing>("pairing", { board, expiresAt });
    await this.ctx.storage.setAlarm(expiresAt);
    return true;
  }

  /** 유효한 코드면 보드 코드를 돌려준다. */
  async resolve(): Promise<string | null> {
    const current = await this.ctx.storage.get<Pairing>("pairing");
    if (!current || current.expiresAt <= Date.now()) return null;
    return current.board;
  }

  /** 만료되면 흔적을 남기지 않는다. */
  async alarm(): Promise<void> {
    await this.ctx.storage.deleteAll();
  }
}
