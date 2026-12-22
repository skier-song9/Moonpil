const ko = {
  tagline: "손으로 그린 것을 AI 에이전트와 바로 주고받는 보드",
  newBoard: "새 보드 만들기",
  creating: "만드는 중…",
  createFailed: "보드를 만들지 못했습니다. 잠시 뒤에 다시 해 주세요.",
  checking: "보드를 여는 중…",
  boardMissing: "보드를 찾을 수 없습니다. 주소가 틀렸거나 만료된 보드입니다.",
  boardError: "보드를 열지 못했습니다. 연결을 확인하고 새로고침해 주세요.",
  quotaExhausted: "아직 베타 버전이므로 금일 무료 한도가 모두 소진되었습니다. 빠른 시일 내에 서비스를 확장할 계획입니다. 이용해 주셔서 감사합니다.",
  quotaReset: "한도는 {time}에 다시 채워집니다.",
  quotaFollow: "GitHub에서 소식 받기",
  quotaSelfHost: "내 컴퓨터에서 돌리기",
  backHome: "처음으로",
  statusConnecting: "연결 중",
  statusConnected: "저장됨",
  statusOffline: "연결 끊김 · 다시 연결하는 중",
  statusExpired: "만료됨",
  leftHours: "{n}시간 남음",
  leftMinutes: "{n}분 남음",
  expiryTitle: "보드 보관 기간",
  expiryHelp: "로그인이 없는 보드라서, 마지막으로 쓴 뒤 24시간이 지나면 서버에서 지워집니다. 보드나 에이전트가 쓸 때마다 다시 늘어납니다.",
  expiryAt: "지금 그대로 두면 {time}쯤 지워집니다.",
  expiryKeep: "남겨 두려면 메뉴의 \"다른 이름으로 저장...\"으로 파일에 저장하세요. 나중에 메뉴의 \"열기\"로 그 파일을 열면 되살아납니다.",
  expiredBanner: "이 보드는 24시간 동안 쓰지 않아 서버에서 지워졌습니다. 화면에 남은 내용은 메뉴의 \"다른 이름으로 저장...\"으로 저장할 수 있고, 새 보드에서 \"열기\"로 이어 쓸 수 있습니다.",
  regions: "영역",
  newRegion: "새 영역 그리기",
  noRegions: "아직 영역이 없습니다. 에이전트에게 보여 줄 부분을 영역으로 지정하세요.",
  regionsHelp: "에이전트에게는 #이름으로 알려 줍니다.",
  rename: "이름 바꾸기",
  renameSave: "저장",
  renameTaken: "비어 있거나 이미 쓰는 이름입니다.",
  wholeBoard: "보드 전체",
  connectAgent: "에이전트 연결",
  connectSessionTitle: "이 보드를 에이전트 대화에 연결",
  connectSessionHelp: "아래 문장을 에이전트 대화에 붙여넣거나 그대로 입력하세요. 코드는 10분 동안 유효합니다.",
  connectSentence: "Moonpil 보드 {code}에 연결해줘",
  connectThen: "연결한 뒤에는 \"#1에서 고칠 곳을 표시해줘\"처럼 #영역이름으로 말하면 됩니다.",
  connectSetupTitle: "처음 한 번: 에이전트에 Moonpil 등록",
  connectSetupHelp: "Claude Code를 쓰는 컴퓨터의 터미널에서 실행하세요.",
  connectLoading: "코드를 만드는 중…",
  connectFailed: "코드를 만들지 못했습니다. 연결을 확인하고 다시 열어 주세요.",
  copy: "복사",
  copied: "복사됨",
  open: "열기",
  openConfirm: "지금 보드의 내용이 불러온 파일의 내용으로 바뀝니다. 계속할까요?",
  openUnsupported: "열 수 없는 파일입니다. 이미지나 Moonpil에서 저장한 보드 파일을 골라 주세요.",
  openImageFailed: "이미지를 넣지 못했습니다. 다른 형식(PNG, JPEG)으로 다시 해 주세요.",
  tooManyImages: "이 보드에 넣을 수 있는 이미지 수를 넘었습니다. 이 이미지는 저장되지 않습니다.",
  language: "언어",
  guideTitle: "쓰는 법",
  guideStep1: "처음 한 번, Claude Code를 쓰는 컴퓨터의 터미널에서 Moonpil을 등록합니다.",
  guideStep1Note: "--scope user가 있어야 어느 폴더에서 연 대화에서도 Moonpil을 쓸 수 있습니다.",
  guideStep2: "새 보드를 만들고, 오른쪽 위의 \"에이전트 연결\"을 눌러 나오는 문장을 Claude Code 대화에 붙여넣습니다. 보드는 iPad에, Claude Code는 노트북에 있다면 화면의 8자리 코드를 노트북에서 직접 쳐도 됩니다.",
  guideStep3: "에이전트에게 보여 줄 부분을 영역으로 감싸면 1, 2, … 이름이 붙습니다. 에이전트에게는 #이름으로 말합니다. 보드 전체는 #all입니다.",
  guideExample: "\"#1에서 고칠 곳을 빨간 원으로 표시해줘\"",
  guideExpiry: "로그인이 없습니다. 보드는 마지막으로 쓴 뒤 24시간이 지나면 지워지니, 남기려면 메뉴의 \"다른 이름으로 저장...\"으로 파일에 저장하세요.",
  close: "닫기",
  boardFull: "보드가 가득 찼습니다(요소 10 MB, 보드 전체 25 MB까지). 마지막 변경의 일부가 서버에 저장되지 않았습니다. 필요 없는 것을 지우거나, 메뉴의 \"다른 이름으로 저장...\"으로 받아 두고 새 보드에서 이어 쓰세요.",
  tooManyRegions: "영역은 30개까지 에이전트에게 보입니다. 그 뒤에 만든 영역은 올라가지 않습니다.",
  tourTitle: "시작 가이드",
  tourTools: "도구를 사용해 원하는 작업을 시작하세요",
  tourConnect: "코드를 에이전트에게 보내 보드와 연결하세요",
  tourRegions: "영역을 지정하고 에이전트에게 '#영역 번호' 또는 '#이름'을 언급하면 에이전트가 참조해요.",
  tourMenu: "각종 설정",
  tourHelp: "명령어, 도움말 모음",
  tourNext: "다음",
  tourDone: "완료",
  tourNever: "다시는 보지 않기",
};

const en: typeof ko = {
  tagline: "A board for passing hand-drawn ideas to your AI agent and back",
  newBoard: "New board",
  creating: "Creating…",
  createFailed: "Could not create a board. Please try again in a moment.",
  checking: "Opening the board…",
  boardMissing: "Board not found. The address is wrong or the board has expired.",
  boardError: "Could not open the board. Check your connection and reload.",
  quotaExhausted: "Moonpil is still in beta, and today's free capacity has been used up. We plan to expand the service soon. Thank you for using Moonpil.",
  quotaReset: "The capacity resets at {time}.",
  quotaFollow: "Follow updates on GitHub",
  quotaSelfHost: "Run it on your own computer",
  backHome: "Home",
  statusConnecting: "Connecting",
  statusConnected: "Saved",
  statusOffline: "Disconnected · reconnecting",
  statusExpired: "Expired",
  leftHours: "{n}h left",
  leftMinutes: "{n}m left",
  expiryTitle: "How long this board is kept",
  expiryHelp: "Boards have no login, so a board is deleted from the server 24 hours after it was last used. Any use by you or your agent extends it.",
  expiryAt: "If left as is, it will be deleted around {time}.",
  expiryKeep: "To keep it, save it to a file with \"Save to...\" in the menu. Open that file later with \"Open\" in the menu to bring it back.",
  expiredBanner: "This board was not used for 24 hours and has been deleted from the server. You can still save what is on screen with \"Save to...\" in the menu, and continue on a new board with \"Open\".",
  regions: "Regions",
  newRegion: "Draw a new region",
  noRegions: "No regions yet. Mark the part you want your agent to see as a region.",
  regionsHelp: "Tell your agent the #name.",
  rename: "Rename",
  renameSave: "Save",
  renameTaken: "That name is empty or already in use.",
  wholeBoard: "Whole board",
  connectAgent: "Connect agent",
  connectSessionTitle: "Connect this board to your agent chat",
  connectSessionHelp: "Paste or type this sentence into your agent chat. The code is valid for 10 minutes.",
  connectSentence: "Connect to Moonpil board {code}",
  connectThen: "After that, refer to a region by #name, for example \"mark what to fix in #1\".",
  connectSetupTitle: "First time only: add Moonpil to your agent",
  connectSetupHelp: "Run this in a terminal on the computer where you use Claude Code.",
  connectLoading: "Getting a code…",
  connectFailed: "Could not get a code. Check your connection and open this panel again.",
  copy: "Copy",
  copied: "Copied",
  open: "Open",
  openConfirm: "The board's content will be replaced by the file you opened. Continue?",
  openUnsupported: "This file can't be opened. Choose an image or a board file saved from Moonpil.",
  openImageFailed: "Could not add that image. Try another format (PNG, JPEG).",
  tooManyImages: "This board has reached its image limit. This image will not be saved.",
  language: "Language",
  guideTitle: "How to use",
  guideStep1: "Once, add Moonpil to Claude Code in a terminal on the computer where you use it.",
  guideStep1Note: "--scope user lets you use Moonpil in a chat started from any folder.",
  guideStep2: "Create a board, press \"Connect agent\" at the top right, and paste the sentence it shows into your Claude Code chat. If the board is on an iPad and Claude Code is on a laptop, you can type the 8-character code on the laptop instead.",
  guideStep3: "Wrap the part you want your agent to see in a region; regions are named 1, 2, and so on. Refer to a region by #name. The whole board is #all.",
  guideExample: "\"Circle in red what I should fix in #1\"",
  guideExpiry: "There is no login. A board is deleted 24 hours after it was last used, so to keep it, save it to a file with \"Save to...\" in the menu.",
  close: "Close",
  boardFull: "This board is full (up to 10 MB of drawing, 25 MB in total). Some of your latest changes were not saved on the server. Delete what you don't need, or save it with \"Save to...\" in the menu and continue on a new board.",
  tooManyRegions: "Your agent can see up to 30 regions. Regions made after that are not uploaded.",
  tourTitle: "Getting started",
  tourTools: "Pick a tool and start working.",
  tourConnect: "Send the code to your agent to connect it to this board.",
  tourRegions: "Mark a region, then mention '#number' or '#name' to your agent and it will look at that region.",
  tourMenu: "Settings",
  tourHelp: "Shortcuts and help",
  tourNext: "Next",
  tourDone: "Done",
  tourNever: "Don't show again",
};

export type Lang = "ko" | "en";
export type MessageKey = keyof typeof ko;

const STORAGE_KEY = "moonpil.lang";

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
