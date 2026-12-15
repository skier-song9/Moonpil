import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { t, type MessageKey } from "./i18n";

// 시작 가이드. 보드를 처음 연 사람에게 위쪽 버튼을 차례로 짚어 준다.
// 가이드는 화면을 가리지 않는다. 짚은 버튼을 실제로 누르거나 "다음"을 누르면 다음으로 넘어간다.

const STORAGE_KEY = "moonpil.guide";

/** 차례로 짚는 곳. 화면에 없는 것(좁은 화면 등)은 건너뛴다. */
const STEPS: { target: string; text: MessageKey }[] = [
  { target: ".App-toolbar", text: "tourTools" },
  { target: ".connect-menu .top-button", text: "tourConnect" },
  { target: ".region-menu .top-button", text: "tourRegions" },
];

/** 차례와 상관없이 마지막 단계가 끝날 때까지 함께 떠 있는 이름표. */
const NOTES: { target: string; text: MessageKey }[] = [
  { target: ".main-menu-trigger", text: "tourMenu" },
  { target: ".help-icon", text: "tourHelp" },
];

const PANEL = ".menu .panel";
/** 왼쪽 위 메뉴 버튼을 눌렀을 때 펼쳐지는 메뉴. */
const DROPDOWN = '[data-testid="dropdown-menu"]';
const BUBBLE_WIDTH = 320;
const EDGE = 8;
/** 이름표의 크기를 어림한 값. 자리를 고르고 겹치는지 볼 때만 쓴다. */
const NOTE_WIDTH = 140;
const NOTE_HEIGHT = 26;
/** 설명 상자의 높이를 어림한 값. 문장이 두 줄일 때의 높이다. */
const BUBBLE_HEIGHT = 120;

type Box = { left: number; top: number; right: number; bottom: number };
type Layout = { width: number; height: number; boxes: Record<string, Box | undefined> };

/** "다시는 보지 않기"를 누른 기기인가. */
function turnedOff(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) === "off";
  } catch {
    // 저장소를 못 쓰는 환경이면 기억할 방법이 없으므로 매번 보여 준다.
    return false;
  }
}

function turnOff(): void {
  try {
    localStorage.setItem(STORAGE_KEY, "off");
  } catch {
    // 저장하지 못하면 이번 화면에서만 닫힌다.
  }
}

function measure(root: Element): Layout {
  const frame = root.getBoundingClientRect();
  const boxes: Layout["boxes"] = {};
  for (const selector of [...STEPS.map((step) => step.target), ...NOTES.map((note) => note.target), PANEL, DROPDOWN]) {
    const rect = root.querySelector(selector)?.getBoundingClientRect();
    if (!rect || rect.width === 0 || rect.height === 0) continue;
    boxes[selector] = {
      left: Math.round(rect.left - frame.left),
      top: Math.round(rect.top - frame.top),
      right: Math.round(rect.right - frame.left),
      bottom: Math.round(rect.bottom - frame.top),
    };
  }
  return { width: Math.round(frame.width), height: Math.round(frame.height), boxes };
}

const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));

/** 짚는 테두리. 버튼보다 조금 크게 두르고, 화면 밖으로 나간 부분은 잘라 낸다. */
function ringStyle(box: Box, layout: Layout) {
  const left = Math.max(box.left - 4, 2);
  const top = Math.max(box.top - 4, 2);
  return {
    left,
    top,
    width: Math.min(box.right + 4, layout.width - 2) - left,
    height: Math.min(box.bottom + 4, layout.height - 2) - top,
  };
}

/**
 * 설명 상자의 자리. 버튼 아래에 두되, 열린 패널이나 펼쳐진 메뉴를 가리면 그 왼쪽, 오른쪽, 아래 순서로 비킨다.
 */
function bubblePlace(box: Box, layout: Layout) {
  const width = Math.min(BUBBLE_WIDTH, layout.width - EDGE * 2);
  const center = (box.left + box.right) / 2;
  const under = box.bottom + 14;
  let left = clamp(center - width / 2, EDGE, layout.width - width - EDGE);
  let top = under;
  for (const selector of [PANEL, DROPDOWN]) {
    const open = layout.boxes[selector];
    if (!open || left >= open.right || left + width <= open.left || top >= open.bottom || top + BUBBLE_HEIGHT <= open.top) continue;
    if (open.left - 12 - width >= EDGE) left = open.left - 12 - width;
    else if (open.right + 12 + width <= layout.width - EDGE) left = open.right + 12;
    else top = open.bottom + 12;
  }
  // 화살표는 상자가 버튼 바로 아래에 있을 때만 붙인다.
  const caret = top === under && center >= left + 16 && center <= left + width - 16 ? center - left : null;
  return { left, top, width, caret };
}

/**
 * 이름표의 자리. 도구 막대와의 사이가 넉넉하면 버튼 옆에 붙인다. 버튼 아래는 메뉴와 속성 패널이 펼쳐지는 자리다.
 * 좁으면 버튼이 화면 위쪽에 있을 때는 아래에, 아래쪽에 있을 때는 위에 붙인다.
 * 그 자리에 메뉴가 펼쳐져 있으면 메뉴가 닫힐 때까지 숨긴다(null).
 */
function notePlace(box: Box, layout: Layout): { className: string; style: Record<string, number> } | null {
  const toolbar = layout.boxes[STEPS[0].target];
  const sameRow = toolbar !== undefined && toolbar.top < box.bottom && toolbar.bottom > box.top;
  if (sameRow && toolbar.left - box.right >= NOTE_WIDTH + 24) {
    return { className: "guide-note guide-note-beside", style: { left: box.right + 12, top: (box.top + box.bottom) / 2 } };
  }
  const below = (box.top + box.bottom) / 2 < layout.height / 2;
  const leftSide = (box.left + box.right) / 2 < layout.width / 2;
  const top = below ? box.bottom + 10 : box.top - 10 - NOTE_HEIGHT;
  const left = leftSide ? Math.max(box.left - 4, EDGE) : Math.min(box.right + 4, layout.width - EDGE) - NOTE_WIDTH;
  const menu = layout.boxes[DROPDOWN];
  if (menu && left < menu.right && left + NOTE_WIDTH > menu.left && top < menu.bottom && top + NOTE_HEIGHT > menu.top) return null;
  return {
    className: "guide-note",
    style: {
      ...(below ? { top } : { bottom: layout.height - box.top + 10 }),
      ...(leftSide ? { left } : { right: Math.max(layout.width - box.right - 4, EDGE) }),
    },
  };
}

export function StartGuide() {
  const [closed, setClosed] = useState(turnedOff);
  const [root, setRoot] = useState<Element | null>(null);
  const [layout, setLayout] = useState<Layout | null>(null);
  const [stepIndex, setStepIndex] = useState(0);

  // 어두운 테마의 색을 같이 받도록 Excalidraw의 화면 안에 그린다.
  useEffect(() => {
    if (!closed) setRoot(document.querySelector(".board .excalidraw"));
  }, [closed]);

  // 버튼의 자리를 잰다. 창 크기가 바뀌거나 패널이 열리고 닫히면 자리가 달라지므로 계속 다시 잰다.
  useEffect(() => {
    if (closed || !root) return;
    let last = "";
    const update = () => {
      const next = measure(root);
      const key = JSON.stringify(next);
      if (key === last) return;
      last = key;
      setLayout(next);
    };
    const soon = () => requestAnimationFrame(update);
    update();
    const timer = setInterval(update, 250);
    window.addEventListener("resize", update);
    document.addEventListener("click", soon, true);
    return () => {
      clearInterval(timer);
      window.removeEventListener("resize", update);
      document.removeEventListener("click", soon, true);
    };
  }, [closed, root]);

  const steps = layout ? STEPS.filter((step) => layout.boxes[step.target]) : [];
  const step = steps[Math.min(stepIndex, steps.length - 1)];
  const last = step !== undefined && step === steps[steps.length - 1];

  function next() {
    if (last) setClosed(true);
    else setStepIndex((index) => index + 1);
  }

  // 짚은 버튼을 누르면 버튼은 제 할 일을 하고, 가이드는 다음으로 넘어간다.
  useEffect(() => {
    if (closed || !root || !step) return;
    const onPress = (event: PointerEvent) => {
      if (event.target instanceof Node && root.querySelector(step.target)?.contains(event.target)) next();
    };
    document.addEventListener("pointerdown", onPress, true);
    return () => document.removeEventListener("pointerdown", onPress, true);
  });

  if (closed || !root || !layout || !step) return null;

  const box = layout.boxes[step.target]!;
  const place = bubblePlace(box, layout);
  return createPortal(
    <div className="start-guide">
      {NOTES.map((note) => {
        const noteBox = layout.boxes[note.target];
        const notePlaced = noteBox && notePlace(noteBox, layout);
        if (!noteBox || !notePlaced) return null;
        return (
          <div key={note.target}>
            <div className="guide-ring guide-ring-note" style={ringStyle(noteBox, layout)} />
            <div className={notePlaced.className} style={notePlaced.style}>
              {t(note.text)}
            </div>
          </div>
        );
      })}
      <div className="guide-ring" style={ringStyle(box, layout)} />
      <div
        className="guide-bubble"
        role="dialog"
        aria-label={t("tourTitle")}
        style={{ left: place.left, top: place.top, width: place.width }}
      >
        {place.caret !== null && <span className="guide-caret" style={{ left: place.caret }} aria-hidden="true" />}
        <p className="guide-text">
          <span className="guide-count">
            {steps.indexOf(step) + 1}/{steps.length}
          </span>
          {t(step.text)}
        </p>
        <div className="guide-actions">
          <button
            className="guide-never"
            onClick={() => {
              turnOff();
              setClosed(true);
            }}
          >
            {t("tourNever")}
          </button>
          <button className="guide-next" onClick={next}>
            {t(last ? "tourDone" : "tourNext")}
          </button>
        </div>
      </div>
    </div>,
    root,
  );
}
