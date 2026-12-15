import { CaptureUpdateAction, convertToExcalidrawElements, getCommonBounds } from "@excalidraw/excalidraw";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { ExcalidrawElementSkeleton } from "@excalidraw/excalidraw/data/transform";
import type { BinaryFiles, ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { assignFrame, countOutside, fitLabel, renameIds, resolveTarget, revealIfOffscreen, type DrawReply } from "./agentCommon";
import type { DrawRequest } from "./agentDraw";

const MARGIN = 24;
const GAP_BELOW_CONTENT = 48;

/**
 * 에이전트가 보낸 Mermaid 글을 고칠 수 있는 도형으로 바꿔 보드에 놓는다.
 * 자리 배치는 Mermaid가 한다. 놓을 곳을 안 주면 있던 내용의 아래에 놓는다.
 */
export async function drawDiagram(api: ExcalidrawImperativeAPI, request: DrawRequest): Promise<DrawReply> {
  const prefix = `moonpil-${request.id}-d`;
  const summarize = (elements: readonly ExcalidrawElement[]) =>
    elements
      .filter((element) => !element.isDeleted && !("containerId" in element && element.containerId))
      .map(({ id, type }) => ({ id, type }));
  const already = api.getSceneElementsIncludingDeleted().filter((element) => element.id.startsWith(prefix));
  if (already.length > 0) return { created: summarize(already) };

  // 변환기는 크므로 처음 쓸 때 불러온다.
  const { parseMermaidToExcalidraw } = await import("@excalidraw/mermaid-to-excalidraw");
  let skeletons: ExcalidrawElementSkeleton[];
  let files: BinaryFiles | undefined;
  try {
    const parsed = await parseMermaidToExcalidraw(request.mermaid ?? "");
    skeletons = parsed.elements as unknown as ExcalidrawElementSkeleton[];
    files = parsed.files as BinaryFiles | undefined;
  } catch (error) {
    return { error: `Mermaid could not read that diagram: ${error instanceof Error ? error.message : String(error)}` };
  }
  const wrapped = fitLabels(skeletons);
  // Mermaid의 노드 이름(A, B 등)이 id가 되므로, 보드에 이미 있는 것과 겹치지 않게 새로 붙인다.
  let created = (convertToExcalidrawElements(skeletons, { regenerateIds: true }) as ExcalidrawElement[]).map((element) =>
    // 줄을 나눈 것은 보이는 글자뿐이다. 원래 내용은 그대로 둔다.
    element.type === "text" && element.containerId && wrapped.has(element.originalText)
      ? ({ ...element, originalText: wrapped.get(element.originalText) ?? element.originalText } as ExcalidrawElement)
      : element,
  );
  if (created.length === 0) return { error: "that diagram has nothing to draw" };

  // 불러오는 동안 보드가 바뀌었을 수 있으므로 여기서 다시 읽는다.
  const all = api.getSceneElementsIncludingDeleted();
  if (all.some((element) => element.id.startsWith(prefix))) {
    return { created: summarize(all.filter((element) => element.id.startsWith(prefix))) };
  }
  const live = api.getSceneElements();
  const target = resolveTarget(live, request.regionId, request.origin);
  if (!target) return { error: "that region no longer exists on the board" };

  // 놓을 자리. 좌표를 받았으면 거기에, 아니면 있던 내용의 아래에 놓는다.
  let left: number;
  let top: number;
  if (request.x !== undefined && request.y !== undefined) {
    left = target.originX + request.x;
    top = target.originY + request.y;
  } else {
    const content = target.frame
      ? live.filter((element) => element.frameId === target.frame?.id)
      : live;
    if (content.length === 0) {
      left = target.originX + MARGIN;
      top = target.originY + MARGIN;
    } else {
      const [minX, , , maxY] = getCommonBounds(content);
      left = target.frame ? target.frame.x + MARGIN : minX;
      top = maxY + GAP_BELOW_CONTENT;
    }
  }
  const [minX, minY] = getCommonBounds(created);
  const dx = left - minX;
  const dy = top - minY;

  const ids = new Map(created.map((element, index) => [element.id, `${prefix}${index}`]));
  created = renameIds(created, (id) => ids.get(id) ?? id).map(
    (element) =>
      ({
        ...element,
        x: element.x + dx,
        y: element.y + dy,
        customData: { ...(element.customData ?? {}), moonpil: "agent" },
      }) as ExcalidrawElement,
  );
  const finished = assignFrame(created, target.frame);

  // 도형으로 바꿀 수 없는 종류의 다이어그램은 그림 한 장으로 온다. 그 그림 파일을 함께 넣는다.
  if (files && Object.keys(files).length > 0) api.addFiles(Object.values(files));
  const wasEmpty = live.length === 0;
  api.updateScene({ elements: [...all, ...finished], captureUpdate: CaptureUpdateAction.IMMEDIATELY });
  revealIfOffscreen(api, finished, wasEmpty);
  return { created: summarize(finished), outside: countOutside(finished, target.frame) };
}

interface DiagramSkeleton {
  id?: string;
  type: string;
  x: number;
  y: number;
  width?: number;
  height?: number;
  points?: number[][];
  label?: { text?: string; fontSize?: number };
}

/**
 * Mermaid는 노드의 크기를 자기 글꼴로 재서 정한다. 보드의 글꼴은 그보다 넓어서(특히 한글)
 * 글자가 낱말 가운데에서 끊긴다. 글자가 안 들어가는 노드를 넓히고,
 * 넓어진 만큼 그 양옆의 것들을 바깥으로 밀어서 노드 사이의 간격과 화살표의 길이를 지킨다.
 * 그런 다음 글자를 낱말 사이에서 줄로 나눈다. 줄을 나눈 글자의 원래 내용을 돌려준다.
 */
function fitLabels(input: ExcalidrawElementSkeleton[]): Map<string, string> {
  const skeletons = input as unknown as DiagramSkeleton[];
  /** 줄을 나눈 글자 → 원래 글자. */
  const wrapped = new Map<string, string>();
  const rewrap = (element: DiagramSkeleton, type: string, width: number) => {
    const text = element.label?.text;
    if (!element.label || !text) return;
    const fit = fitLabel(type, width, text, element.label.fontSize ?? 20);
    if (fit.text === text) return;
    wrapped.set(fit.text, text);
    element.label.text = fit.text;
  };
  const growth: Array<{ node: DiagramSkeleton; width: number }> = [];
  for (const node of skeletons) {
    if (!["rectangle", "ellipse", "diamond"].includes(node.type)) continue;
    const text = node.label?.text;
    if (!text || !node.width || !node.height) continue;
    const fit = fitLabel(node.type, node.width, text, node.label?.fontSize ?? 20);
    if (fit.width > node.width) growth.push({ node, width: fit.width });
  }

  for (const { node, width } of growth) {
    const oldWidth = node.width ?? 0;
    const half = (width - oldWidth) / 2;
    const left = node.x;
    const right = node.x + oldWidth;
    const top = node.y;
    const bottom = node.y + (node.height ?? 0);
    const center = (left + right) / 2;
    /** 가로 위치를 옮긴다. 노드의 왼쪽은 왼쪽으로, 오른쪽은 오른쪽으로, 노드 안은 비례해서. */
    const move = (x: number) =>
      x <= left ? x - half : x >= right ? x + half : x + ((x - center) / (oldWidth / 2)) * half;

    for (const element of skeletons) {
      if (element.points && element.points.length > 0) {
        const moved = element.points.map(([x, y]) => [move(element.x + x), y]);
        element.x = moved[0][0];
        element.points = moved.map(([x, y]) => [x - element.x, y]);
        continue;
      }
      const elementWidth = element.width ?? 0;
      const elementRight = element.x + elementWidth;
      if (element.type === "line" || element.type === "arrow") {
        // 점 없이 시작과 너비·높이로 적힌 선. 양 끝을 따로 옮긴다.
        const start = move(element.x);
        element.width = move(elementRight) - start;
        element.x = start;
        continue;
      }
      const encloses =
        element === node ||
        (element.x <= left && elementRight >= right && element.y <= top && element.y + (element.height ?? 0) >= bottom);
      if (encloses) {
        // 넓히는 노드와, 그것을 감싸는 묶음 상자는 양쪽으로 늘어난다.
        element.x -= half;
        element.width = elementWidth + half * 2;
      } else {
        // 나머지는 크기는 그대로 두고 자리만 옮긴다.
        element.x = move(element.x + elementWidth / 2) - elementWidth / 2;
      }
    }
  }

  // 넓힌 뒤의 크기로, 글자를 낱말 사이에서 줄로 나눈다.
  for (const element of skeletons) {
    if (["rectangle", "ellipse", "diamond"].includes(element.type) && element.width) {
      rewrap(element, element.type, element.width);
    } else if (element.type === "arrow" || element.type === "line") {
      const xs = element.points?.map(([x]) => x) ?? [0, element.width ?? 0];
      rewrap(element, element.type, Math.max(...xs) - Math.min(...xs));
    }
  }
  return wrapped;
}
