import { CaptureUpdateAction, convertToExcalidrawElements } from "@excalidraw/excalidraw";
import type { ExcalidrawElement, ExcalidrawTextElement } from "@excalidraw/excalidraw/element/types";
import type { ExcalidrawElementSkeleton } from "@excalidraw/excalidraw/data/transform";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import {
  boxOf,
  changed,
  connect,
  fitLabel,
  resolveTarget,
  strokeColor,
  styleProps,
  type DrawReply,
  type StyleInput,
} from "./agentCommon";
import type { DrawRequest } from "./agentDraw";

/** 서버가 검사해서 넘겨 준 고치기 요청 하나. worker/shapes.ts의 CleanEdit와 같다. */
export interface AgentEdit extends StyleInput {
  id: string;
  delete?: boolean;
  text?: string;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  fontSize?: number;
  textColor?: string;
}

type Linear = ExcalidrawElement & {
  points: ReadonlyArray<readonly [number, number]>;
  startBinding: { elementId: string } | null;
  endBinding: { elementId: string } | null;
};
const isLinear = (element: ExcalidrawElement): element is Linear => element.type === "arrow" || element.type === "line";
const isText = (element: ExcalidrawElement): element is ExcalidrawTextElement => element.type === "text";
const CONTAINERS = new Set(["rectangle", "ellipse", "diamond"]);

/**
 * 에이전트가 id로 고른 요소를 고치거나 지운다.
 * 하나라도 잘못되면 아무것도 바꾸지 않는다. 같은 요청이 두 번 와도 결과가 같다(좌표는 절대값이다).
 */
export function applyEdits(api: ExcalidrawImperativeAPI, request: DrawRequest): DrawReply {
  const edits = request.edits ?? [];
  const all = api.getSceneElementsIncludingDeleted();
  const live = api.getSceneElements();
  const target = resolveTarget(live, request.regionId, request.origin);
  if (!target) return { error: "that region no longer exists on the board" };

  const original = new Map(all.map((element) => [element.id, element]));
  const next = new Map<string, ExcalidrawElement>();
  const added: ExcalidrawElement[] = [];
  const get = (id: string) => next.get(id) ?? original.get(id);
  const set = (element: ExcalidrawElement, updates: Record<string, unknown>) => {
    const base = next.get(element.id) ?? element;
    // 한 요청 안에서 같은 요소를 여러 번 바꿔도 version은 한 번만 올린다.
    const updated = next.has(element.id)
      ? ({ ...base, ...updates } as ExcalidrawElement)
      : changed(base, updates);
    next.set(element.id, updated);
    return updated;
  };
  const labelOf = (element: ExcalidrawElement): ExcalidrawTextElement | undefined => {
    const bound = (get(element.id)?.boundElements ?? []).find((item) => item.type === "text");
    const label = bound ? get(bound.id) : undefined;
    return label && !label.isDeleted && isText(label) ? label : undefined;
  };

  const problems: string[] = [];
  const moved = new Set<string>();
  let deleted = 0;
  let changedCount = 0;

  edits.forEach((edit, index) => {
    const where = `edits[${index}]`;
    const element = get(edit.id);
    if (!element || element.isDeleted) return void problems.push(`${where}: there is no element with id ${edit.id}`);
    if (element.type === "frame") {
      return void problems.push(`${where}: ${edit.id} is a region. Regions belong to the user and cannot be changed`);
    }

    // ---- 지우기 ----
    if (edit.delete) {
      set(element, { isDeleted: true });
      deleted++;
      for (const bound of element.boundElements ?? []) {
        const other = get(bound.id);
        if (!other || other.isDeleted) continue;
        if (bound.type === "text") {
          set(other, { isDeleted: true });
        } else if (isLinear(other)) {
          // 이 요소에 붙어 있던 화살표는 남기되, 붙은 것만 푼다.
          set(other, {
            startBinding: other.startBinding?.elementId === element.id ? null : other.startBinding,
            endBinding: other.endBinding?.elementId === element.id ? null : other.endBinding,
          });
        }
      }
      if (isText(element) && element.containerId) {
        const container = get(element.containerId);
        if (container) {
          set(container, { boundElements: (container.boundElements ?? []).filter((item) => item.id !== element.id) });
        }
      }
      if (isLinear(element)) {
        for (const binding of [element.startBinding, element.endBinding]) {
          const other = binding ? get(binding.elementId) : undefined;
          if (other) set(other, { boundElements: (other.boundElements ?? []).filter((item) => item.id !== element.id) });
        }
      }
      return;
    }
    changedCount++;

    // ---- 서식 ----
    const style = styleProps(edit, element.type);
    if (isText(element) && edit.textColor !== undefined) style.strokeColor = strokeColor(edit.textColor, element.strokeColor);
    if (Object.keys(style).length > 0) set(element, style);
    if (!isText(element) && edit.textColor !== undefined) {
      const label = labelOf(element);
      if (label) set(label, { strokeColor: strokeColor(edit.textColor, label.strokeColor) });
    }

    // ---- 옮기기와 크기 ----
    const wantsMove = edit.x !== undefined || edit.y !== undefined;
    const wantsResize = edit.width !== undefined || edit.height !== undefined;
    if (wantsResize && !CONTAINERS.has(element.type) && element.type !== "image") {
      return void problems.push(`${where}: only rectangles, ellipses, diamonds and images can be resized. Delete ${edit.id} and draw it again`);
    }
    if (wantsMove || wantsResize) {
      const current = get(element.id) as ExcalidrawElement;
      const x = edit.x !== undefined ? target.originX + edit.x : current.x;
      const y = edit.y !== undefined ? target.originY + edit.y : current.y;
      const width = edit.width ?? current.width;
      const height = edit.height ?? current.height;
      const dx = x - current.x;
      const dy = y - current.y;
      set(current, { x, y, width, height });
      moved.add(element.id);
      const label = labelOf(element);
      if (label) {
        // 글자는 도형의 가운데에 둔다.
        set(label, isLinear(element) ? { x: label.x + dx, y: label.y + dy } : { x: x + (width - label.width) / 2, y: y + (height - label.height) / 2 });
      }
    }

    // ---- 글자 ----
    if (edit.text !== undefined || edit.fontSize !== undefined) {
      const current = get(element.id) as ExcalidrawElement;
      if (isText(current) && !current.containerId) {
        const content = edit.text ?? current.originalText ?? current.text;
        const [measured] = convertToExcalidrawElements(
          [{ type: "text", x: current.x, y: current.y, text: content, fontSize: edit.fontSize ?? current.fontSize, fontFamily: current.fontFamily } as ExcalidrawElementSkeleton],
          { regenerateIds: true },
        ) as ExcalidrawTextElement[];
        set(current, {
          text: measured.text,
          originalText: measured.originalText,
          width: measured.width,
          height: measured.height,
          fontSize: measured.fontSize,
          lineHeight: measured.lineHeight,
        });
        return;
      }
      // 도형이나 화살표의 글자. 글자를 재고 줄을 나누는 일은 Excalidraw의 변환에 맡긴다.
      const host = isText(current) && current.containerId ? get(current.containerId) : current;
      if (!host || !(CONTAINERS.has(host.type) || isLinear(host))) {
        return void problems.push(`${where}: ${edit.id} cannot hold text`);
      }
      const label = labelOf(host);
      const content = edit.text ?? label?.originalText ?? label?.text ?? "";
      const fontSize = edit.fontSize ?? label?.fontSize ?? 20;
      // 글자는 낱말 사이에서만 줄을 나눈다. 낱말 하나가 안 들어가면 도형을 가운데를 지키며 넓힌다.
      const fit = fitLabel(host.type, host.width, content, fontSize, label?.fontFamily);
      const skeleton = {
        type: host.type,
        x: host.x - (fit.width - host.width) / 2,
        y: host.y,
        width: fit.width,
        height: host.height,
        ...(isLinear(host) ? { points: host.points } : {}),
        label: { text: fit.text, fontSize, ...(label ? { fontFamily: label.fontFamily } : {}) },
      } as unknown as ExcalidrawElementSkeleton;
      const built = convertToExcalidrawElements([skeleton], { regenerateIds: true }) as ExcalidrawElement[];
      const builtHost = built.find((item) => !isText(item));
      const builtLabel = built.find(isText);
      if (!builtHost || !builtLabel) return void problems.push(`${where}: could not set the text of ${edit.id}`);
      if (content === "") {
        if (label) {
          set(label, { isDeleted: true });
          set(host, { boundElements: (host.boundElements ?? []).filter((item) => item.id !== label.id) });
        }
        return;
      }
      // 글자가 길어 도형이 커졌으면 도형의 크기도 따라간다.
      if (!isLinear(host) && (builtHost.width !== host.width || builtHost.height !== host.height)) {
        set(host, { x: builtHost.x, y: builtHost.y, width: builtHost.width, height: builtHost.height });
        moved.add(host.id);
      }
      const measured = {
        text: builtLabel.text,
        originalText: content,
        x: builtLabel.x,
        y: builtLabel.y,
        width: builtLabel.width,
        height: builtLabel.height,
        fontSize: builtLabel.fontSize,
        lineHeight: builtLabel.lineHeight,
      };
      if (label) {
        set(label, measured);
      } else {
        const labelId = `moonpil-${request.id}-e${index}`;
        if (!original.has(labelId)) {
          added.push({
            ...builtLabel,
            originalText: content,
            id: labelId,
            containerId: host.id,
            frameId: host.frameId,
            strokeColor: strokeColor(edit.textColor, host.backgroundColor !== "transparent" ? "#1e1e1e" : host.strokeColor),
            customData: { moonpil: "agent" },
          } as ExcalidrawElement);
          set(host, { boundElements: [...(get(host.id)?.boundElements ?? []), { id: labelId, type: "text" }] });
        }
      }
    }
  });
  if (problems.length > 0) return { error: problems.join("; ") };

  // ---- 옮긴 요소에 붙어 있던 화살표를 따라가게 한다 ----
  const arrows = new Set<string>();
  for (const id of moved) {
    for (const bound of get(id)?.boundElements ?? []) if (bound.type === "arrow") arrows.add(bound.id);
  }
  for (const arrowId of arrows) {
    const arrow = get(arrowId);
    if (!arrow || arrow.isDeleted || !isLinear(arrow) || moved.has(arrowId)) continue;
    const from = arrow.startBinding ? get(arrow.startBinding.elementId) : undefined;
    const to = arrow.endBinding ? get(arrow.endBinding.elementId) : undefined;
    const before = original.get(arrowId) as Linear;
    const last = before.points[before.points.length - 1];
    let start: [number, number] = [before.x, before.y];
    let end: [number, number] = [before.x + last[0], before.y + last[1]];
    if (from && to && !from.isDeleted && !to.isDeleted && before.points.length === 2) {
      const ends = connect(boxOf(from), boxOf(to));
      if (!ends) continue;
      ({ start, end } = ends);
    } else {
      // 한쪽만 붙어 있거나 꺾인 화살표는, 옮긴 만큼 그쪽 끝만 옮긴다.
      const shift = (element: ExcalidrawElement | undefined): [number, number] => {
        const old = element ? original.get(element.id) : undefined;
        return element && old && moved.has(element.id)
          ? [element.x + element.width / 2 - (old.x + old.width / 2), element.y + element.height / 2 - (old.y + old.height / 2)]
          : [0, 0];
      };
      const [startDx, startDy] = shift(from);
      const [endDx, endDy] = shift(to);
      start = [start[0] + startDx, start[1] + startDy];
      end = [end[0] + endDx, end[1] + endDy];
    }
    const inner = before.points.slice(1, -1).map(([px, py]) => [px + before.x - start[0], py + before.y - start[1]]);
    const points = [[0, 0], ...inner, [end[0] - start[0], end[1] - start[1]]];
    const xs = points.map((point) => point[0]);
    const ys = points.map((point) => point[1]);
    const label = labelOf(arrow);
    set(arrow, {
      x: start[0],
      y: start[1],
      points,
      width: Math.max(...xs) - Math.min(...xs),
      height: Math.max(...ys) - Math.min(...ys),
    });
    if (label && points.length === 2) {
      set(label, { x: (start[0] + end[0]) / 2 - label.width / 2, y: (start[1] + end[1]) / 2 - label.height / 2 });
    }
  }

  if (next.size === 0 && added.length === 0) return { changed: 0, deleted: 0 };
  api.updateScene({
    elements: [...all.map((element) => next.get(element.id) ?? element), ...added],
    captureUpdate: CaptureUpdateAction.IMMEDIATELY,
  });
  return { changed: changedCount, deleted };
}
