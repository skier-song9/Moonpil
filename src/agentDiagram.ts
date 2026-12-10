import { CaptureUpdateAction, convertToExcalidrawElements, getCommonBounds } from "@excalidraw/excalidraw";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { ExcalidrawElementSkeleton } from "@excalidraw/excalidraw/data/transform";
import type { BinaryFiles, ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { assignFrame, countOutside, renameIds, resolveTarget, revealIfOffscreen, type DrawReply } from "./agentCommon";
import type { DrawRequest } from "./agentDraw";

const MARGIN = 24;
const GAP_BELOW_CONTENT = 48;

/**
 * 에이전트가 보낸 Mermaid 글을 고칠 수 있는 도형으로 바꿔 보드에 놓는다.
 * 자리 배치는 Mermaid가 한다. 놓을 곳을 안 주면 있던 내용의 아래에 놓는다.
 */
export async function drawDiagram(api: ExcalidrawImperativeAPI, request: DrawRequest): Promise<DrawReply> {
  const prefix = `pilgi-${request.id}-d`;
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
  // Mermaid의 노드 이름(A, B 등)이 id가 되므로, 보드에 이미 있는 것과 겹치지 않게 새로 붙인다.
  let created = convertToExcalidrawElements(skeletons, { regenerateIds: true }) as ExcalidrawElement[];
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
        customData: { ...(element.customData ?? {}), pilgi: "agent" },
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
