// 헷갈리는 글자(0/o, 1/l/i)를 뺀 31자.
const ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";

/** 보드 코드: 24자리, 약 119비트. 이것을 아는 것이 접근 권한이다. */
export const BOARD_CODE_PATTERN = /^[a-hjkmnp-z2-9]{24}$/;
/** 짧은 연결 코드: 8자리. 몇 분만 유효하고, 사람이 보고 칠 수 있게 짧다. */
export const PAIR_CODE_PATTERN = /^[a-hjkmnp-z2-9]{8}$/;
export const PAIR_TTL_MS = 10 * 60 * 1000;

function randomCode(length: number): string {
  let code = "";
  while (code.length < length) {
    for (const byte of crypto.getRandomValues(new Uint8Array(length))) {
      // 31의 배수 구간(0~247)만 써서 글자마다 확률이 같게 한다.
      if (byte < 248 && code.length < length) code += ALPHABET[byte % ALPHABET.length];
    }
  }
  return code;
}

export const newBoardCode = (): string => randomCode(24);
export const newPairCode = (): string => randomCode(8);

/** 사용자가 친 코드에서 공백과 줄표를 빼고 소문자로 맞춘다. `K7M2-QX4P` → `k7m2qx4p` */
export function cleanCode(input: string): string {
  return input.toLowerCase().replace(/[\s\-_]/g, "");
}

/** 짧은 코드를 읽기 좋게 네 자리씩 끊는다. */
export function formatPairCode(code: string): string {
  return `${code.slice(0, 4)}-${code.slice(4)}`.toUpperCase();
}
