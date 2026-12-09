const ko = {
  tagline: "손으로 그린 것을 AI 에이전트와 바로 주고받는 보드",
  newBoard: "새 보드 만들기",
  creating: "만드는 중…",
  createFailed: "보드를 만들지 못했습니다. 잠시 뒤에 다시 해 주세요.",
  checking: "보드를 여는 중…",
  boardMissing: "보드를 찾을 수 없습니다. 주소가 틀렸거나 만료된 보드입니다.",
  boardError: "보드를 열지 못했습니다. 연결을 확인하고 새로고침해 주세요.",
  backHome: "처음으로",
  statusConnecting: "연결 중",
  statusConnected: "저장됨",
  statusOffline: "연결 끊김 · 다시 연결하는 중",
};

const en: typeof ko = {
  tagline: "A board for passing hand-drawn ideas to your AI agent and back",
  newBoard: "New board",
  creating: "Creating…",
  createFailed: "Could not create a board. Please try again in a moment.",
  checking: "Opening the board…",
  boardMissing: "Board not found. The address is wrong or the board has expired.",
  boardError: "Could not open the board. Check your connection and reload.",
  backHome: "Home",
  statusConnecting: "Connecting",
  statusConnected: "Saved",
  statusOffline: "Disconnected · reconnecting",
};

export type Lang = "ko" | "en";
export type MessageKey = keyof typeof ko;

const STORAGE_KEY = "pilgi.lang";

function detect(): Lang {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === "ko" || saved === "en") return saved;
  } catch {
    // 저장소를 못 쓰는 환경이면 브라우저 언어를 따른다.
  }
  return navigator.language.toLowerCase().startsWith("ko") ? "ko" : "en";
}

export const lang: Lang = detect();

export function t(key: MessageKey): string {
  return (lang === "ko" ? ko : en)[key];
}

/** 언어를 바꾸고 화면을 다시 불러온다. */
export function switchLang(next: Lang): void {
  try {
    localStorage.setItem(STORAGE_KEY, next);
  } catch {
    // 저장하지 못해도 이번 화면에서는 바꿀 수 없으므로 그대로 둔다.
  }
  location.reload();
}

export const excalidrawLangCode = lang === "ko" ? "ko-KR" : "en";
