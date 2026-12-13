/**
 * Cloudflare 무료 플랜의 하루 한도를 다 썼다는 응답인가 (worker/quota.ts).
 *
 * - 서버의 보드 저장소 한도를 다 쓰면 서버가 503 {error:"quota_exhausted"}로 알린다.
 * - Worker 요청 한도를 다 쓰면 서버 코드가 돌지 않고 Cloudflare가 429를 돌려준다. 본문이 우리 JSON이 아니다.
 *   서버가 직접 돌려주는 429(너무 잦은 요청)는 언제나 {error:"rate_limited"}를 담고 있어서 구별된다.
 */
export async function isQuotaResponse(response: Response): Promise<boolean> {
  if (response.status !== 429 && response.status !== 503) return false;
  let error: unknown;
  try {
    error = ((await response.clone().json()) as { error?: unknown } | null)?.error;
  } catch {
    error = undefined;
  }
  if (response.status === 503) return error === "quota_exhausted";
  return typeof error !== "string";
}
