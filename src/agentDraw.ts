import { CaptureUpdateAction, convertToExcalidrawElements, getCommonBounds } from "@excalidraw/excalidraw";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { ExcalidrawElementSkeleton } from "@excalidraw/excalidraw/data/transform";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { WHOLE_BOARD_ID, wholeBoardOrigin } from "./regions";

/** 서버가 검사해서 넘겨 준 도형. worker/mcp.ts의 CleanShape와 같다. */
export interface AgentShape {
  type: "ellipse" | "rectangle" | "diamond" | "arrow" | "line" | "text";
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  around?: string;
  padding?: number;
  points?: Array<[number, number]>;
  text?: string;
  fontSize?: number;
  color?: string;
}

export interface DrawRequest {
  id: number;
  regionId: string;
  /** 보드 전체에 그릴 때만 있다. 에이전트가 본 이미지에서 좌표 (0, 0)이 캔버스의 어디였는지. */
  origin: { x: number; y: number } | null;
  shapes: AgentShape[];
}

/** 그렸으면 created, 못 그렸으면 error. 하나라도 잘못되면 아무것도 그리지 않는다. */
export interface DrawReply {
  created?: Array<{ id: string; type: string }>;
  error?: string;
}

const COLORS: Record<string, string> = {
  red: "#e03131",
  orange: "#f08c00",
  yellow: "#f5b800",
  green: "#2f9e44",
  blue: "#1971c2",
  purple: "#9c36b5",
  pink: "#c2255c",
  black: "#1e1e1e",
  gray: "#868e96",
  grey: "#868e96",
};
const DEFAULT_COLOR = COLORS.red;
const DEFAULT_PADDING = 12;

function resolveColor(color: string | undefined): string {
  if (!color) return DEFAULT_COLOR;
  const key = color.trim().toLowerCase();
  if (COLORS[key]) return COLORS[key];
  return /^#([0-9a-f]{3}|[0-9a-f]{6})$/.test(key) ? key : DEFAULT_COLOR;
}

/**
 * 에이전트가 보낸 도형을 캔버스에 그린다.
 * 도형의 id는 요청 번호로 정한다. 같은 요청이 두 번 와도 겹쳐 그려지지 않는다.
 */
export function drawAgentShapes(api: ExcalidrawImperativeAPI, request: DrawRequest): DrawReply {
  const all = api.getSceneElementsIncludingDeleted();
  const prefix = `pilgi-${request.id}-`;
  const already = all.filter((element) => element.id.startsWith(prefix));
  if (already.length > 0) {
    return { created: already.filter((element) => !element.isDeleted).map(({ id, type }) => ({ id, type })) };
  }

  // 영역의 지금 위치를 기준으로 삼는다. 에이전트가 읽은 뒤에 영역이 옮겨졌어도 맞게 들어간다.
  const live = api.getSceneElements();
  let originX: number;
  let originY: number;
  let frameId: string | null = null;
  if (request.regionId === WHOLE_BOARD_ID) {
    [originX, originY] = request.origin ? [request.origin.x, request.origin.y] : wholeBoardOrigin(live);
  } else {
    const frame = live.find((element) => element.id === request.regionId && element.type === "frame");
    if (!frame) return { error: "that region no longer exists on the board" };
    originX = frame.x;
    originY = frame.y;
    frameId = frame.id;
  }

  const skeletons: ExcalidrawElementSkeleton[] = [];
  const problems: string[] = [];
  request.shapes.forEach((shape, index) => {
    const id = `${prefix}${index}`;
    const strokeColor = resolveColor(shape.color);
    const common = { id, strokeColor, strokeWidth: 2, roughness: 1, frameId, customData: { pilgi: "agent" } };

    if (shape.type === "text") {
      skeletons.push({
        ...common,
        type: "text",
        x: originX + (shape.x ?? 0),
        y: originY + (shape.y ?? 0),
        text: shape.text ?? "",
        fontSize: shape.fontSize ?? 20,
      } as ExcalidrawElementSkeleton);
      return;
    }

    if (shape.type === "arrow" || shape.type === "line") {
      const points = shape.points ?? [];
      const [startX, startY] = points[0];
      skeletons.push({
        ...common,
        type: shape.type,
        x: originX + startX,
        y: originY + startY,
        points: points.map(([x, y]) => [x - startX, y - startY]),
        ...(shape.text ? { label: { text: shape.text, strokeColor } } : {}),
      } as unknown as ExcalidrawElementSkeleton);
      return;
    }

    let x: number;
    let y: number;
    let width: number;
    let height: number;
    if (shape.around) {
      const target = live.find((element) => element.id === shape.around);
      if (!target) {
        problems.push(`shapes[${index}]: there is no element with id ${shape.around}`);
        return;
      }
      const padding = shape.padding ?? DEFAULT_PADDING;
      const [minX, minY, maxX, maxY] = getCommonBounds([target]);
      x = minX - padding;
      y = minY - padding;
      width = maxX - minX + padding * 2;
      height = maxY - minY + padding * 2;
      // 원은 네모난 요소의 모서리를 자르므로 조금 더 크게 잡는다.
      if (shape.type === "ellipse") {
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
    skeletons.push({
      ...common,
      type: shape.type,
      x,
      y,
      width,
      height,
      backgroundColor: "transparent",
      ...(shape.text ? { label: { text: shape.text, strokeColor } } : {}),
    } as ExcalidrawElementSkeleton);
  });

  if (problems.length > 0) return { error: problems.join("; ") };
  if (skeletons.length === 0) return { error: "nothing to draw" };

  let created: ExcalidrawElement[];
  try {
    created = convertToExcalidrawElements(skeletons, { regenerateIds: false });
  } catch (error) {
    return { error: `could not build the shapes: ${String(error)}` };
  }
  // 도형 안의 글자처럼 딸려 생긴 요소도 같은 영역에 넣고, 요청 번호가 붙은 id로 맞춘다.
  const renamed = new Map<string, string>();
  let extra = 0;
  for (const element of created) {
    if (!element.id.startsWith(prefix)) renamed.set(element.id, `${prefix}x${extra++}`);
  }
  const fixId = (id: string) => renamed.get(id) ?? id;
  // 영역 밖으로 삐져나가는 도형은 영역에 넣지 않는다. 영역에 넣으면 테두리에서 잘려 보인다.
  const frame = frameId ? live.find((element) => element.id === frameId) : null;
  const outside = new Set<string>();
  if (frame) {
    for (const element of created) {
      const [minX, minY, maxX, maxY] = getCommonBounds([element]);
      if (minX < frame.x || minY < frame.y || maxX > frame.x + frame.width || maxY > frame.y + frame.height) {
        outside.add(element.id);
        // 도형 안의 글자는 도형을 따라간다.
        for (const bound of element.boundElements ?? []) outside.add(bound.id);
      }
    }
  }
  const finished = created.map((element) => {
    const next = {
      ...element,
      id: fixId(element.id),
      frameId: outside.has(element.id) ? null : frameId,
    } as Record<string, unknown>;
    if (typeof next.containerId === "string") next.containerId = fixId(next.containerId);
    if (Array.isArray(next.boundElements)) {
      next.boundElements = (next.boundElements as Array<{ id: string; type: string }>).map((bound) => ({
        ...bound,
        id: fixId(bound.id),
      }));
    }
    return next as unknown as ExcalidrawElement;
  });

  api.updateScene({
    elements: [...all, ...finished],
    // 사용자가 되돌리기로 에이전트의 그림을 지울 수 있게 한다.
    captureUpdate: CaptureUpdateAction.IMMEDIATELY,
  });

  // 딸려 생긴 글자 요소는 빼고, 에이전트가 요청한 도형만 알려 준다.
  const extras = new Set(renamed.values());
  return {
    created: finished.filter((element) => !extras.has(element.id)).map(({ id, type }) => ({ id, type })),
  };
}
