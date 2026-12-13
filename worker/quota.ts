import { json } from "./http";

/**
 * Cloudflare 무료 플랜의 하루 한도를 다 썼을 때.
 *
 * Worker 요청(하루 10만 건)을 다 쓰면 이 코드는 아예 돌지 않고, Cloudflare가 /api와 /mcp에 429를
 * 돌려준다(본문은 우리 JSON이 아니다). 화면은 그것을 보고 안내한다(src/quota.ts).
 * Durable Object의 한도(쓰기 행 등)를 다 쓰면 Worker는 돌지만 저장소 쓰기가 오류를 낸다.
 * 그때는 여기서 알아보고 503 {error:"quota_exhausted"}로 알린다.
 */
export const QUOTA_ERROR = "quota_exhausted";

/** 에이전트에게 돌려줄 안내. 한국어 사용자에게 그대로 전할 수 있게 한국어 문장도 붙인다. */
export const QUOTA_MESSAGE_FOR_AGENTS =
  "Moonpil is still in beta and today's free usage limit has been used up, so the board cannot be changed right now. " +
  "It resets at 00:00 UTC (09:00 KST). Tell the user this message: " +
  "아직 베타 버전이므로 금일 무료 한도가 모두 소진되었습니다. 빠른 시일 내에 서비스를 확장할 계획입니다. 이용해 주셔서 감사합니다.";

/**
 * 무료 한도를 넘겨서 난 오류인가. Durable Object가 한도를 넘겼을 때의 정확한 문구는 문서에 없어서
 * 넓게 알아본다. 처음 보는 문구를 찾을 수 있게 원래 오류를 로그에 남긴다.
 */
export function isQuotaError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  const quota = /free tier|exceeded|quota|daily limit/i.test(message);
  if (quota) console.error("Moonpil: 무료 한도로 보이는 오류", message);
  return quota;
}

export function quotaResponse(): Response {
  return json({ error: QUOTA_ERROR }, 503);
}

/**
 * 확인용으로만 쓴다(env.QUOTA_TEST_FROM). 그 시각(밀리초) 뒤로는 저장소 쓰기가 한도 초과 오류를 낸다.
 * 배포에서는 넣지 않는다.
 */
export function simulateQuota(sql: SqlStorage, from: string | undefined): SqlStorage {
  const start = Number(from);
  if (!Number.isFinite(start) || start <= 0) return sql;
  return new Proxy(sql, {
    get(target, property) {
      if (property === "exec") {
        return (query: string, ...bindings: unknown[]) => {
          if (Date.now() >= start && /^\s*(INSERT|UPDATE|DELETE|REPLACE)\b/i.test(query)) {
            throw new Error("Exceeded allowed rows written in Durable Objects free tier (simulated)");
          }
          return target.exec(query, ...bindings);
        };
      }
      const value = Reflect.get(target, property, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}
