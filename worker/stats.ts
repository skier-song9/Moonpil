import { DurableObject } from "cloudflare:workers";
import type { Env } from "./env";

/**
 * 쓰임을 세는 숫자 (F18, D15). 객체는 서비스 전체에 하나다.
 *
 * 로그인이 없으므로 사람이 아니라 보드를 센다. 남기는 것은 날짜별 숫자 다섯 개가 전부이고,
 * 보드의 코드, 내용, 접속한 곳, 브라우저는 여기에 오지 않는다.
 *
 * 날짜는 보드가 만들어진 날(UTC)이다. 보드가 만료될 때의 결과도 그 보드가 만들어진 날의 줄에 더한다.
 * 그래서 한 줄이 "그날 만들어진 보드들이 어떻게 되었나"를 말하고, 만든 수에서 만료된 수를 빼면
 * 아직 결과가 정해지지 않은 보드의 수다. 비율은 만료된 수로 나눠서 본다.
 */

export type StatsEvent =
  | { type: "created" }
  /** 보드가 지워질 때 한 번. 에이전트가 붙었는가, 읽기와 그리기가 모두 있었는가. */
  | { type: "expired"; connected: boolean; roundTrip: boolean };

export interface DayCounts {
  /** 보드가 만들어진 날 (UTC, YYYY-MM-DD) */
  day: string;
  created: number;
  expired: number;
  /** 만든 수에서 만료된 수를 뺀 것. 아직 살아 있어 결과가 정해지지 않았다. */
  pending: number;
  /** 만료된 보드 가운데 에이전트의 도구 호출이 한 번 이상 있었던 것 */
  connected: number;
  /** 만료된 보드 가운데 에이전트가 영역을 읽고, 그린 것이 화면에 나타난 것 */
  roundTrip: number;
}

const MAX_DAYS = 400;

export class Stats extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // 날짜를 정수(20261222)로 두면 줄 하나를 고칠 때 쓰기 행이 하나다. 글자 열쇠는 색인까지 두 행이 든다.
    ctx.storage.sql.exec(
      `CREATE TABLE IF NOT EXISTS days (
         day INTEGER PRIMARY KEY,
         created INTEGER NOT NULL DEFAULT 0,
         expired INTEGER NOT NULL DEFAULT 0,
         connected INTEGER NOT NULL DEFAULT 0,
         round_trip INTEGER NOT NULL DEFAULT 0
       )`,
    );
  }

  /** `createdAt`은 그 보드가 만들어진 시각(밀리초)이다. */
  record(createdAt: number, event: StatsEvent): void {
    const add =
      event.type === "created"
        ? [1, 0, 0, 0]
        : [0, 1, event.connected ? 1 : 0, event.connected && event.roundTrip ? 1 : 0];
    this.ctx.storage.sql.exec(
      `INSERT INTO days (day, created, expired, connected, round_trip) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(day) DO UPDATE SET
         created = created + excluded.created,
         expired = expired + excluded.expired,
         connected = connected + excluded.connected,
         round_trip = round_trip + excluded.round_trip`,
      dayNumber(createdAt),
      ...add,
    );
  }

  /** 최근 날짜부터. */
  list(days: number): DayCounts[] {
    const limit = Math.min(Math.max(Math.trunc(days) || 0, 1), MAX_DAYS);
    return this.ctx.storage.sql
      .exec("SELECT day, created, expired, connected, round_trip FROM days ORDER BY day DESC LIMIT ?", limit)
      .toArray()
      .map((row) => {
        const day = String(row.day);
        const created = row.created as number;
        const expired = row.expired as number;
        return {
          day: `${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6, 8)}`,
          created,
          expired,
          // 지표를 넣기 전에 만들어진 보드는 만료만 세어지므로 0 아래로 내려가지 않게 한다.
          pending: Math.max(created - expired, 0),
          connected: row.connected as number,
          roundTrip: row.round_trip as number,
        };
      });
  }
}

function dayNumber(time: number): number {
  const date = new Date(time);
  return date.getUTCFullYear() * 10000 + (date.getUTCMonth() + 1) * 100 + date.getUTCDate();
}
