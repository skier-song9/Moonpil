import { convertToExcalidrawElements, getCommonBounds } from "@excalidraw/excalidraw";
import type { ExcalidrawElementSkeleton } from "@excalidraw/excalidraw/data/transform";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { WHOLE_BOARD_ID, wholeBoardOrigin } from "./regions";

// 에이전트의 요청(그리기, 다이어그램, 고치기)이 함께 쓰는 것들.

/** 화면이 서버에 돌려주는 답. 하나라도 잘못되면 아무것도 하지 않고 error만 준다. */
export interface DrawReply {
  created?: Array<{ id: string; type: string; name?: string }>;
  changed?: number;
  deleted?: number;
  /** 영역에 다 들어가지 않아 영역 밖에 놓인 요소의 수. */
  outside?: number;
  error?: string;
}

/** 영역에 그리라고 했는데 영역 밖에 놓인 요소를 센다. 도형 안의 글자는 세지 않는다. */
export function countOutside(finished: readonly ExcalidrawElement[], frame: ExcalidrawElement | null): number {
  if (!frame) return 0;
  return finished.filter((element) => element.frameId !== frame.id && !("containerId" in element && element.containerId)).length;
}

/** 요청이 가리키는 곳. 좌표 (0, 0)이 캔버스의 어디인지와, 요소를 넣을 영역(프레임). */
export interface Target {
  originX: number;
  originY: number;
  frame: ExcalidrawElement | null;
}

export function resolveTarget(
  live: readonly ExcalidrawElement[],
  regionId: string,
  origin: { x: number; y: number } | null,
): Target | null {
  if (regionId === WHOLE_BOARD_ID) {
    const [originX, originY] = origin ? [origin.x, origin.y] : wholeBoardOrigin(live);
    return { originX, originY, frame: null };
  }
  const frame = live.find((element) => element.id === regionId && element.type === "frame");
  return frame ? { originX: frame.x, originY: frame.y, frame } : null;
}

// ---- 색과 서식 -----------------------------------------------------------------

// Excalidraw의 색 고르는 칸에 있는 색들. 선에는 진한 색, 바탕에는 옅은 색을 쓴다.
const STROKE_COLORS: Record<string, string> = {
  black: "#1e1e1e",
  red: "#e03131",
  orange: "#f08c00",
  yellow: "#f5b800",
  green: "#2f9e44",
  teal: "#0c8599",
  blue: "#1971c2",
  purple: "#9c36b5",
  pink: "#c2255c",
  gray: "#868e96",
  grey: "#868e96",
  white: "#ffffff",
};
const FILL_COLORS: Record<string, string> = {
  red: "#ffc9c9",
  orange: "#ffd8a8",
  yellow: "#ffec99",
  green: "#b2f2bb",
  teal: "#99e9f2",
  blue: "#a5d8ff",
  purple: "#eebefa",
  pink: "#fcc2d7",
  gray: "#e9ecef",
  grey: "#e9ecef",
  white: "#ffffff",
  black: "#1e1e1e",
};
const HEX = /^#([0-9a-f]{3}|[0-9a-f]{6})$/;

export function strokeColor(color: string | undefined, fallback: string): string {
  if (!color) return fallback;
  const key = color.trim().toLowerCase();
  if (STROKE_COLORS[key]) return STROKE_COLORS[key];
  return HEX.test(key) ? key : fallback;
}

/** 바탕색. 색 이름은 옅은 색으로 바꾼다. "none"이면 투명. */
export function fillColor(color: string | undefined): string | undefined {
  if (color === undefined) return undefined;
  const key = color.trim().toLowerCase();
  if (key === "none" || key === "transparent" || key === "") return "transparent";
  if (FILL_COLORS[key]) return FILL_COLORS[key];
  return HEX.test(key) ? key : undefined;
}

export const BLACK = STROKE_COLORS.black;
export const RED = STROKE_COLORS.red;

/** 도형과 고치기 요청이 함께 쓰는 서식 항목. */
export interface StyleInput {
  color?: string;
  fill?: string;
  fillStyle?: "solid" | "hachure" | "cross-hatch";
  strokeWidth?: number;
  strokeStyle?: "solid" | "dashed" | "dotted";
  rounded?: boolean;
  opacity?: number;
  roughness?: number;
}

/** 서식 항목을 Excalidraw 요소의 속성으로 바꾼다. 주어진 항목만 담는다. */
export function styleProps(style: StyleInput, type: string): Record<string, unknown> {
  const props: Record<string, unknown> = {};
  if (style.color !== undefined) {
    const color = strokeColor(style.color, "");
    if (color) props.strokeColor = color;
  }
  const fill = fillColor(style.fill);
  if (fill !== undefined) {
    props.backgroundColor = fill;
    if (fill !== "transparent" && style.fillStyle === undefined) props.fillStyle = "solid";
  }
  if (style.fillStyle !== undefined) props.fillStyle = style.fillStyle;
  if (style.strokeWidth !== undefined) props.strokeWidth = style.strokeWidth;
  if (style.strokeStyle !== undefined) props.strokeStyle = style.strokeStyle;
  if (style.opacity !== undefined) props.opacity = style.opacity;
  if (style.roughness !== undefined) props.roughness = style.roughness;
  if (style.rounded !== undefined) {
    // 사각형과 마름모는 3번(크기에 맞춰 둥글림), 선은 2번(부드럽게 휘어짐)이 Excalidraw의 방식이다.
    const kind = type === "arrow" || type === "line" ? 2 : 3;
    props.roundness = style.rounded ? { type: kind } : null;
  }
  return props;
}

// ---- 요소 다루기 ---------------------------------------------------------------

const nonce = () => Math.floor(Math.random() * 2 ** 31);

/** 요소를 바꾼 새 요소를 만든다. 서버와 다른 화면이 바뀐 것을 알도록 version을 올린다. */
export function changed<T extends ExcalidrawElement>(element: T, updates: Record<string, unknown>): T {
  return { ...element, ...updates, version: element.version + 1, versionNonce: nonce(), updated: Date.now() } as T;
}

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
  type: string;
}

export function boxOf(element: ExcalidrawElement): Box {
  const [minX, minY, maxX, maxY] = getCommonBounds([element]);
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY, type: element.type };
}

/**
 * 상자의 가운데에서 (towardX, towardY) 쪽으로 나가다가 테두리와 만나는 점.
 * gap만큼 바깥으로 더 나간 점을 준다. 타원과 마름모는 그 모양대로 계산한다.
 */
function edgePoint(box: Box, towardX: number, towardY: number, gap: number): [number, number] | null {
  const centerX = box.x + box.width / 2;
  const centerY = box.y + box.height / 2;
  const dx = towardX - centerX;
  const dy = towardY - centerY;
  const length = Math.hypot(dx, dy);
  if (length < 1) return null;
  const halfWidth = Math.max(box.width / 2, 1);
  const halfHeight = Math.max(box.height / 2, 1);
  let scale: number;
  if (box.type === "ellipse") {
    scale = 1 / Math.hypot(dx / halfWidth, dy / halfHeight);
  } else if (box.type === "diamond") {
    scale = 1 / (Math.abs(dx) / halfWidth + Math.abs(dy) / halfHeight);
  } else {
    scale = Math.min(dx === 0 ? Infinity : halfWidth / Math.abs(dx), dy === 0 ? Infinity : halfHeight / Math.abs(dy));
  }
  const reach = scale * length + gap;
  return [centerX + (dx / length) * reach, centerY + (dy / length) * reach];
}

export const BINDING_GAP = 6;

/** 두 상자를 잇는 곧은 선의 양 끝. 두 상자가 겹쳐 있으면 null. */
export function connect(from: Box, to: Box): { start: [number, number]; end: [number, number] } | null {
  const fromCenter: [number, number] = [from.x + from.width / 2, from.y + from.height / 2];
  const toCenter: [number, number] = [to.x + to.width / 2, to.y + to.height / 2];
  const start = edgePoint(from, toCenter[0], toCenter[1], BINDING_GAP);
  const end = edgePoint(to, fromCenter[0], fromCenter[1], BINDING_GAP);
  if (!start || !end) return null;
  // 끝점이 서로를 지나쳤으면 상자가 겹친 것이다.
  const direction = (toCenter[0] - fromCenter[0]) * (end[0] - start[0]) + (toCenter[1] - fromCenter[1]) * (end[1] - start[1]);
  return direction > 0 ? { start, end } : null;
}

/** 화살표에 요소를 붙인다. 요소를 옮기면 화살표가 따라온다. */
export function bindingTo(elementId: string): { elementId: string; focus: number; gap: number } {
  return { elementId, focus: 0, gap: BINDING_GAP };
}

/** 요소의 boundElements에 화살표를 적는다. 이미 있으면 그대로 둔다. */
export function withBoundArrow<T extends ExcalidrawElement>(element: T, arrowId: string): T {
  const bound = element.boundElements ?? [];
  if (bound.some((item) => item.id === arrowId)) return element;
  return changed(element, { boundElements: [...bound, { id: arrowId, type: "arrow" }] });
}

/**
 * 영역 밖으로 삐져나가는 요소는 영역에 넣지 않는다. 넣으면 영역의 테두리에서 잘려 보인다.
 * 딸린 글자(도형 안의 글자)는 도형을 따라간다.
 */
export function assignFrame(created: ExcalidrawElement[], frame: ExcalidrawElement | null): ExcalidrawElement[] {
  if (!frame) return created.map((element) => ({ ...element, frameId: null }) as ExcalidrawElement);
  const outside = new Set<string>();
  for (const element of created) {
    const [minX, minY, maxX, maxY] = getCommonBounds([element]);
    if (minX < frame.x || minY < frame.y || maxX > frame.x + frame.width || maxY > frame.y + frame.height) {
      outside.add(element.id);
      for (const bound of element.boundElements ?? []) if (bound.type === "text") outside.add(bound.id);
    }
  }
  return created.map((element) => ({ ...element, frameId: outside.has(element.id) ? null : frame.id }) as ExcalidrawElement);
}

/** 요소의 id를 바꾸고, 서로를 가리키는 곳(딸린 글자, 화살표가 붙은 곳)도 함께 바꾼다. */
export function renameIds(elements: ExcalidrawElement[], rename: (id: string) => string): ExcalidrawElement[] {
  return elements.map((element) => {
    const next = { ...element, id: rename(element.id) } as Record<string, unknown>;
    if (typeof next.containerId === "string") next.containerId = rename(next.containerId);
    if (Array.isArray(next.boundElements)) {
      next.boundElements = (next.boundElements as Array<{ id: string; type: string }>).map((bound) => ({
        ...bound,
        id: rename(bound.id),
      }));
    }
    for (const key of ["startBinding", "endBinding"] as const) {
      const binding = next[key] as { elementId: string } | null | undefined;
      if (binding) next[key] = { ...binding, elementId: rename(binding.elementId) };
    }
    return next as unknown as ExcalidrawElement;
  });
}

/**
 * 새로 그린 것이 지금 화면에 하나도 안 보이면 그쪽으로 화면을 옮긴다.
 * 사용자가 무언가를 그리는 중이면 건드리지 않는다.
 */
export function revealIfOffscreen(
  api: ExcalidrawImperativeAPI,
  elements: readonly ExcalidrawElement[],
  /** 보드가 비어 있었으면, 보이더라도 새 그림에 화면을 맞춘다. */
  always = false,
): void {
  if (elements.length === 0) return;
  const appState = api.getAppState();
  if (appState.newElement || appState.multiElement || appState.selectedElementsAreBeingDragged || appState.editingTextElement) {
    return;
  }
  const zoom = appState.zoom.value;
  const left = -appState.scrollX;
  const top = -appState.scrollY;
  const viewWidth = appState.width / zoom;
  const viewHeight = appState.height / zoom;
  const [minX, minY, maxX, maxY] = getCommonBounds(elements);
  const visible = maxX > left && minX < left + viewWidth && maxY > top && minY < top + viewHeight;
  if (visible && !always) return;
  // 지금 배율로 다 보이면 자리만 옮긴다. 안 들어올 때만 작게 줄인다. 사용자가 정한 배율보다 크게 키우지는 않는다.
  const fits = maxX - minX <= viewWidth * 0.8 && maxY - minY <= viewHeight * 0.7;
  api.scrollToContent(
    elements as ExcalidrawElement[],
    fits ? { animate: true } : { fitToViewport: true, viewportZoomFactor: 0.8, maxZoom: zoom, animate: true },
  );
}

// ---- 도형 안의 글자 ----
// Excalidraw는 도형보다 긴 글자를 줄로 나눌 때, 한글·한자·가나는 아무 글자 사이에서나 끊는다.
// 그래서 "토크나이저"가 "토 / 크나이저"처럼 낱말 가운데에서 끊긴다.
// 여기서 낱말 사이에서만 끊어 미리 줄을 나누고, 낱말 하나가 도형보다 길면 도형을 그만큼 넓힌다.

const isLine = (type: string) => type === "arrow" || type === "line";
/** 도형 안에서(화살표라면 그 위에서) 글자 한 줄이 쓸 수 있는 너비 (Excalidraw가 쓰는 식과 같다). */
const roomIn = (type: string, width: number, fontSize: number) =>
  isLine(type)
    ? Math.max(width * 0.7, fontSize * 11)
    : type === "ellipse"
      ? Math.round((width / 2) * Math.SQRT2) - 10
      : type === "diamond"
        ? Math.round(width / 2) - 10
        : width - 10;
/** 그 너비의 줄이 들어가려면 도형이 얼마나 넓어야 하는가. */
const widthFor = (type: string, room: number) =>
  type === "ellipse" ? Math.ceil(((room + 10) / Math.SQRT2) * 2) + 2 : type === "diamond" ? 2 * (room + 10) + 2 : room + 10;

const lineWidths = new Map<string, number>();
function lineWidth(text: string, fontSize: number, fontFamily?: number): number {
  const key = `${fontFamily ?? ""}/${fontSize}/${text}`;
  let width = lineWidths.get(key);
  if (width === undefined) {
    const [element] = convertToExcalidrawElements([
      { type: "text", x: 0, y: 0, text, fontSize, ...(fontFamily ? { fontFamily } : {}) } as ExcalidrawElementSkeleton,
    ]);
    width = element?.width ?? text.length * fontSize;
    if (lineWidths.size > 2000) lineWidths.clear();
    lineWidths.set(key, width);
  }
  return width;
}

/**
 * 도형 안에 쓸 글자를 낱말 사이에서 줄로 나눈다.
 * 돌려주는 text는 줄을 나눈 글자, width는 그 글자가 들어가는 도형의 너비다 (받은 것보다 좁아지지는 않는다).
 * 화살표와 선은 넓히지 않고 줄만 나눈다. 그때 width는 선이 가로로 차지하는 너비다.
 */
export function fitLabel(
  type: string,
  width: number,
  content: string,
  fontSize: number,
  fontFamily?: number,
): { text: string; width: number } {
  if ((!(width > 0) && !isLine(type)) || content.trim() === "") return { text: content, width };
  const measure = (text: string) => lineWidth(text, fontSize, fontFamily);
  const paragraphs = content.split("\n").map((paragraph) => paragraph.split(" ").filter((word) => word !== ""));
  const widest = Math.max(0, ...paragraphs.flat().map(measure));
  let room = roomIn(type, width, fontSize);
  let fitted = width;
  if (widest + 1 > room && !isLine(type)) {
    room = Math.ceil(widest) + 2;
    fitted = Math.max(width, widthFor(type, room));
    room = roomIn(type, fitted, fontSize);
  }
  const lines: string[] = [];
  for (const words of paragraphs) {
    let line = "";
    for (const word of words) {
      const longer = line === "" ? word : `${line} ${word}`;
      if (line !== "" && measure(longer) + 1 > room) {
        lines.push(line);
        line = word;
      } else {
        line = longer;
      }
    }
    lines.push(line);
  }
  return { text: lines.join("\n"), width: fitted };
}
