import { CaptureUpdateAction, convertToExcalidrawElements, getCommonBounds } from "@excalidraw/excalidraw";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { ExcalidrawElementSkeleton } from "@excalidraw/excalidraw/data/transform";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import {
  BLACK,
  RED,
  assignFrame,
  bindingTo,
  countOutside,
  fitLabel,
  boxOf,
  connect,
  renameIds,
  resolveTarget,
  revealIfOffscreen,
  strokeColor,
  styleProps,
  withBoundArrow,
  type Box,
  type DrawReply,
  type StyleInput,
} from "./agentCommon";
import { applyEdits, type AgentEdit } from "./agentEdit";
import { drawDiagram } from "./agentDiagram";

export type { DrawReply } from "./agentCommon";

/** 서버가 검사해서 넘겨 준 도형. worker/shapes.ts의 CleanShape와 같다. */
export interface AgentShape extends StyleInput {
  type: "ellipse" | "rectangle" | "diamond" | "arrow" | "line" | "text";
  /** 에이전트가 붙인 이름. 같은 요청의 화살표가 from, to로 가리킬 수 있다. */
  name?: string;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  around?: string;
  padding?: number;
  points?: Array<[number, number]>;
  /** 화살표와 선: 이어 줄 요소. 같은 요청의 name이거나 보드에 있는 요소의 id. */
  from?: string;
  to?: string;
  text?: string;
  fontSize?: number;
  textColor?: string;
  /** 글자: x가 글자의 왼쪽 끝인지, 가운데인지, 오른쪽 끝인지. */
  anchor?: "left" | "center" | "right";
  startArrowhead?: string;
  endArrowhead?: string;
}

/** 서버가 화면에 넘기는 요청. kind에 따라 쓰는 항목이 다르다. */
export interface DrawRequest {
  id: number;
  kind?: "shapes" | "diagram" | "edit";
  regionId: string;
  /** 보드 전체에 그릴 때만 있다. 에이전트가 본 이미지에서 좌표 (0, 0)이 캔버스의 어디였는지. */
  origin: { x: number; y: number } | null;
  shapes?: AgentShape[];
  mermaid?: string;
  x?: number;
  y?: number;
  edits?: AgentEdit[];
}

const DEFAULT_PADDING = 12;
const ARROWHEADS: Record<string, string | null> = {
  none: null,
  arrow: "arrow",
  triangle: "triangle",
  circle: "circle",
  dot: "circle",
  bar: "bar",
  diamond: "diamond",
};

// 같은 요청이 처리 중에 한 번 더 오면(다시 연결했을 때) 같은 답을 준다.
const inFlight = new Map<number, Promise<DrawReply>>();

/** 에이전트의 요청을 종류에 맞게 처리한다. */
export function handleAgentRequest(api: ExcalidrawImperativeAPI, request: DrawRequest): Promise<DrawReply> {
  const running = inFlight.get(request.id);
  if (running) return running;
  const work = (async () => {
    if (request.kind === "diagram") return drawDiagram(api, request);
    if (request.kind === "edit") return applyEdits(api, request);
    return drawAgentShapes(api, request);
  })()
    .catch((error): DrawReply => ({ error: String(error) }))
    .finally(() => inFlight.delete(request.id));
  inFlight.set(request.id, work);
  return work;
}

/**
 * 에이전트가 보낸 도형을 캔버스에 그린다.
 * 도형의 id는 요청 번호로 정한다. 같은 요청이 두 번 와도 겹쳐 그려지지 않는다.
 */
export function drawAgentShapes(api: ExcalidrawImperativeAPI, request: DrawRequest): DrawReply {
  const shapes = request.shapes ?? [];
  const all = api.getSceneElementsIncludingDeleted();
  const prefix = `moonpil-${request.id}-`;
  const nameOf = (id: string) => shapes[Number(id.slice(prefix.length))]?.name;
  const already = all.filter((element) => element.id.startsWith(prefix) && /^\d+$/.test(element.id.slice(prefix.length)));
  if (already.length > 0) {
    return {
      created: already.filter((element) => !element.isDeleted).map(({ id, type }) => ({ id, type, name: nameOf(id) })),
    };
  }

  const live = api.getSceneElements();
  const target = resolveTarget(live, request.regionId, request.origin);
  if (!target) return { error: "that region no longer exists on the board" };
  const { originX, originY } = target;
  const problems: string[] = [];

  /** 모든 도형에 공통으로 들어가는 속성. 색을 안 줬으면 표시(around)는 빨강, 나머지는 검정. */
  const baseProps = (shape: AgentShape, index: number) => ({
    id: `${prefix}${index}`,
    strokeColor: strokeColor(shape.color, shape.around ? RED : BLACK),
    strokeWidth: 2,
    roughness: 1,
    customData: { moonpil: "agent" },
    ...styleProps(shape, shape.type),
  });
  /** 도형 안에 쓰는 글자의 색. 따로 안 줬으면, 바탕을 칠한 도형은 검정, 아니면 선과 같은 색. */
  const labelOf = (shape: AgentShape, stroke: string) =>
    shape.text
      ? {
          label: {
            text: shape.text,
            fontSize: shape.fontSize ?? 20,
            strokeColor: strokeColor(shape.textColor, shape.fill && shape.fill !== "none" ? BLACK : stroke),
          },
        }
      : {};

  // ---- 1. 도형, 글자, 좌표로 준 선 ----
  const firstPass: ExcalidrawElementSkeleton[] = [];
  /** 줄을 미리 나눈 글자의 원래 내용 (도형의 id로 찾는다). */
  const wrapped = new Map<string, string>();
  shapes.forEach((shape, index) => {
    const base = baseProps(shape, index);
    if (shape.type === "text") {
      firstPass.push({
        ...base,
        strokeColor: strokeColor(shape.textColor ?? shape.color, BLACK),
        type: "text",
        x: originX + (shape.x ?? 0),
        y: originY + (shape.y ?? 0),
        text: shape.text ?? "",
        fontSize: shape.fontSize ?? 20,
      } as ExcalidrawElementSkeleton);
      return;
    }
    if (shape.type === "arrow" || shape.type === "line") {
      if (shape.from || shape.to) return; // 2단계에서 만든다.
      const points = shape.points ?? [];
      const [startX, startY] = points[0];
      firstPass.push({
        ...base,
        type: shape.type,
        x: originX + startX,
        y: originY + startY,
        points: points.map(([x, y]) => [x - startX, y - startY]),
        ...labelOf(shape, base.strokeColor),
      } as unknown as ExcalidrawElementSkeleton);
      return;
    }

    let x: number;
    let y: number;
    let width: number;
    let height: number;
    if (shape.around) {
      const marked = live.find((element) => element.id === shape.around);
      if (!marked) {
        problems.push(`shapes[${index}]: there is no element with id ${shape.around}`);
        return;
      }
      const padding = shape.padding ?? DEFAULT_PADDING;
      const [minX, minY, maxX, maxY] = getCommonBounds([marked]);
      x = minX - padding;
      y = minY - padding;
      width = maxX - minX + padding * 2;
      height = maxY - minY + padding * 2;
      if (shape.type === "ellipse") {
        // 타원은 모서리가 잘려 나가므로, 안쪽 내용이 다 들어오도록 키운다.
        const growX = width * 0.21;
        const growY = height * 0.21;
        x -= growX;
        y -= growY;
        width += growX * 2;
        height += growY * 2;
      }
    } else {
      x = originX + (shape.x ?? 0);
      y = originY + (shape.y ?? 0);
      width = shape.width ?? 0;
      height = shape.height ?? 0;
    }
    // 글자는 낱말 사이에서만 줄을 나눈다. 낱말 하나가 안 들어가면 도형을 가운데를 지키며 넓힌다.
    let label = labelOf(shape, base.strokeColor);
    if (label.label) {
      const fit = fitLabel(shape.type, width, label.label.text, label.label.fontSize);
      x -= (fit.width - width) / 2;
      width = fit.width;
      if (fit.text !== label.label.text) {
        wrapped.set(base.id, label.label.text);
        label = { label: { ...label.label, text: fit.text } };
      }
    }
    firstPass.push({
      backgroundColor: "transparent",
      ...base,
      type: shape.type,
      x,
      y,
      width,
      height,
      ...label,
    } as ExcalidrawElementSkeleton);
  });
  if (problems.length > 0) return { error: problems.join("; ") };

  let created: ExcalidrawElement[];
  try {
    created = convertToExcalidrawElements(firstPass, { regenerateIds: false });
  } catch (error) {
    return { error: `could not build the shapes: ${String(error)}` };
  }

  // 가운데나 오른쪽 끝을 기준으로 준 글자는, 실제로 잰 너비만큼 옮긴다.
  created = created.map((element) => {
    // 줄을 나눈 것은 보이는 글자뿐이다. 원래 내용은 그대로 둬서 사용자가 고칠 때 줄바꿈이 끼어들지 않게 한다.
    if (element.type === "text" && element.containerId && wrapped.has(element.containerId)) {
      return { ...element, originalText: wrapped.get(element.containerId) ?? element.originalText };
    }
    if (element.type !== "text" || !element.id.startsWith(prefix)) return element;
    const anchor = shapes[Number(element.id.slice(prefix.length))]?.anchor;
    if (anchor === "center") return { ...element, x: element.x - element.width / 2 };
    if (anchor === "right") return { ...element, x: element.x - element.width };
    return element;
  });

  // ---- 2. 요소와 요소를 잇는 선 ----
  // 글자가 길면 도형이 커지므로, 도형을 다 만든 뒤에 그 크기를 보고 선의 끝을 정한다.
  const named = new Map<string, string>();
  shapes.forEach((shape, index) => {
    if (shape.name) named.set(shape.name, `${prefix}${index}`);
  });
  const createdById = new Map(created.map((element) => [element.id, element]));
  const existingChanges = new Map<string, ExcalidrawElement>();
  /** 이름이나 id로 요소를 찾는다. 이번에 만든 것이 먼저다. */
  const find = (reference: string): ExcalidrawElement | undefined =>
    createdById.get(named.get(reference) ?? "") ??
    createdById.get(reference) ??
    existingChanges.get(reference) ??
    live.find((element) => element.id === reference);

  const connectors: Array<{ index: number; fromId?: string; toId?: string }> = [];
  const secondPass: ExcalidrawElementSkeleton[] = [];
  shapes.forEach((shape, index) => {
    if ((shape.type !== "arrow" && shape.type !== "line") || !(shape.from || shape.to)) return;
    const where = `shapes[${index}]`;
    const fromElement = shape.from ? find(shape.from) : undefined;
    const toElement = shape.to ? find(shape.to) : undefined;
    if (shape.from && !fromElement) return void problems.push(`${where}: there is no element named or with id "${shape.from}"`);
    if (shape.to && !toElement) return void problems.push(`${where}: there is no element named or with id "${shape.to}"`);

    // 한쪽만 요소에 붙이면, 다른 쪽 끝은 points의 첫 점(또는 끝 점)이다.
    const loose = (point: [number, number] | undefined): Box | null =>
      point ? { x: originX + point[0], y: originY + point[1], width: 0, height: 0, type: "point" } : null;
    const fromBox = fromElement ? boxOf(fromElement) : loose(shape.points?.[0]);
    const toBox = toElement ? boxOf(toElement) : loose(shape.points?.[shape.points.length - 1]);
    if (!fromBox || !toBox) {
      return void problems.push(`${where}: give both \`from\` and \`to\`, or one of them plus \`points\` for the free end`);
    }
    const ends = connect(
      fromElement ? fromBox : { ...fromBox, x: fromBox.x - 1, y: fromBox.y - 1, width: 2, height: 2 },
      toElement ? toBox : { ...toBox, x: toBox.x - 1, y: toBox.y - 1, width: 2, height: 2 },
    );
    if (!ends) return void problems.push(`${where}: the two ends overlap, so there is no room for a line between them`);
    const start = fromElement ? ends.start : ([fromBox.x, fromBox.y] as [number, number]);
    const end = toElement ? ends.end : ([toBox.x, toBox.y] as [number, number]);
    const base = baseProps(shape, index);
    let label = labelOf(shape, base.strokeColor);
    if (label.label) {
      const fit = fitLabel(shape.type, Math.abs(end[0] - start[0]), label.label.text, label.label.fontSize);
      if (fit.text !== label.label.text) {
        wrapped.set(base.id, label.label.text);
        label = { label: { ...label.label, text: fit.text } };
      }
    }
    secondPass.push({
      ...base,
      type: shape.type,
      x: start[0],
      y: start[1],
      points: [
        [0, 0],
        [end[0] - start[0], end[1] - start[1]],
      ],
      ...label,
    } as unknown as ExcalidrawElementSkeleton);
    connectors.push({ index, fromId: fromElement?.id, toId: toElement?.id });
  });
  if (problems.length > 0) return { error: problems.join("; ") };

  if (secondPass.length > 0) {
    let lines: ExcalidrawElement[];
    try {
      lines = convertToExcalidrawElements(secondPass, { regenerateIds: false });
    } catch (error) {
      return { error: `could not build the arrows: ${String(error)}` };
    }
    for (const built of lines) {
      const line =
        built.type === "text" && built.containerId && wrapped.has(built.containerId)
          ? ({ ...built, originalText: wrapped.get(built.containerId) ?? built.originalText } as ExcalidrawElement)
          : built;
      created.push(line);
      createdById.set(line.id, line);
    }
    // 화살표를 요소에 붙여, 사용자가 요소를 옮기면 화살표가 따라오게 한다.
    const bindArrowTo = (arrowId: string, elementId: string | undefined, key: "startBinding" | "endBinding") => {
      if (!elementId) return;
      const arrow = createdById.get(arrowId);
      if (!arrow || arrow.type !== "arrow") return;
      createdById.set(arrowId, { ...arrow, [key]: bindingTo(elementId) } as ExcalidrawElement);
      const own = createdById.get(elementId);
      if (own) {
        const bound = own.boundElements ?? [];
        createdById.set(elementId, { ...own, boundElements: [...bound, { id: arrowId, type: "arrow" }] } as ExcalidrawElement);
      } else {
        const existing = existingChanges.get(elementId) ?? live.find((element) => element.id === elementId);
        if (existing) existingChanges.set(elementId, withBoundArrow(existing, arrowId));
      }
    };
    for (const { index, fromId, toId } of connectors) {
      bindArrowTo(`${prefix}${index}`, fromId, "startBinding");
      bindArrowTo(`${prefix}${index}`, toId, "endBinding");
    }
    created = created.map((element) => createdById.get(element.id) ?? element);
  }
  if (created.length === 0) return { error: "nothing to draw" };

  // 화살촉은 변환이 기본값으로 덮어쓸 수 있어서 마지막에 적는다.
  created = created.map((element) => {
    if (!element.id.startsWith(prefix) || (element.type !== "arrow" && element.type !== "line")) return element;
    const shape = shapes[Number(element.id.slice(prefix.length))];
    if (!shape) return element;
    const head = (value: string | undefined, fallback: string | null) =>
      value !== undefined && value in ARROWHEADS ? ARROWHEADS[value] : fallback;
    return {
      ...element,
      startArrowhead: head(shape.startArrowhead, null),
      endArrowhead: head(shape.endArrowhead, element.type === "arrow" ? "arrow" : null),
    } as ExcalidrawElement;
  });

  // 도형에 글자를 넣으면 글자 요소가 따로 생긴다. 그 id도 요청 번호로 정해 둔다.
  const renamed = new Map<string, string>();
  let extra = 0;
  for (const element of created) {
    if (!element.id.startsWith(prefix)) renamed.set(element.id, `${prefix}x${extra++}`);
  }
  const finished = assignFrame(
    renameIds(created, (id) => renamed.get(id) ?? id),
    target.frame,
  );

  const wasEmpty = live.length === 0;
  api.updateScene({
    elements: [...all.map((element) => existingChanges.get(element.id) ?? element), ...finished],
    // 사용자가 되돌리기로 에이전트의 그림을 지울 수 있게 한다.
    captureUpdate: CaptureUpdateAction.IMMEDIATELY,
  });
  revealIfOffscreen(api, finished, wasEmpty);

  // 딸려 생긴 글자 요소는 빼고, 에이전트가 요청한 도형만 알려 준다.
  const extras = new Set(renamed.values());
  return {
    created: finished
      .filter((element) => !extras.has(element.id))
      .map(({ id, type }) => ({ id, type, name: nameOf(id) })),
    outside: countOutside(finished, target.frame),
  };
}
