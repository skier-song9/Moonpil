import {
  CaptureUpdateAction,
  elementsOverlappingBBox,
  exportToBlob,
  getCommonBounds,
  hashElementsVersion,
  newElementWith,
} from "@excalidraw/excalidraw";
import type {
  ExcalidrawElement,
  ExcalidrawFrameElement,
  NonDeletedExcalidrawElement,
} from "@excalidraw/excalidraw/element/types";
import type { AppState, ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { t } from "./i18n";
import { isQuotaResponse } from "./quota";

/** 보드 전체를 가리키는 영역의 id. 이름은 서버가 "전체"와 "all"로 받아 준다. */
export const WHOLE_BOARD_ID = "all";

/** 에이전트에게 넘기는 요소 한 줄. 좌표는 영역의 왼쪽 위를 (0, 0)으로 한다. */
export interface RegionElement {
  id: string;
  type: string;
  x: number;
  y: number;
  width: number;
  height: number;
  text?: string;
  color?: string;
  /** 바탕색. 투명이면 없다. */
  fill?: string;
  /** 실선이 아닐 때: dashed, dotted. */
  strokeStyle?: string;
  fontSize?: number;
  /** 화살표와 선이 붙어 있는 요소의 id. */
  from?: string;
  to?: string;
  /** 에이전트가 그린 것인가. */
  agent?: boolean;
}

export interface RegionSnapshot {
  /** 이 화면의 시계로 그린 시각. 서버가 요소의 updated와 견주어, 그 뒤에 바뀐 것이 있는지 본다. */
  takenAt: number;
  id: string;
  name: string;
  /** 캔버스 좌표계에서 영역의 위치와 크기. */
  x: number;
  y: number;
  width: number;
  height: number;
  imageWidth: number;
  imageHeight: number;
  mimeType: string;
  /** base64로 적은 이미지. */
  image: string;
  elements: RegionElement[];
}

export interface RegionInfo {
  id: string;
  name: string;
}

// 이미지의 긴 변. 이보다 큰 영역은 줄여서 보낸다.
const MAX_IMAGE_SIDE = 1568;
// 서버가 한 행에 담을 수 있는 크기에 맞춘 한도 (base64로 늘어나기 전의 바이트).
const MAX_IMAGE_BYTES = 1_200_000;
const WHOLE_BOARD_PADDING = 24;
// 영역 이미지를 미리 올려 두는 것은 화면이 꺼지거나 잠들었을 때를 위한 것이다. 화면이 열려 있으면
// 에이전트가 읽을 때 그 순간의 영역을 새로 받아 가므로(worker/board.ts의 requestSnapshot) 자주 올릴 필요가 없다.
// 그래서 바뀐 뒤 이만큼 손을 멈췄을 때 올린다. 올릴 때마다 요청 한 건과 쓰기 한 행이 든다(PRD §10의 4번).
const SNAPSHOT_QUIET_MS = 4000;
// 쉬지 않고 계속 쓰는 동안에도 이보다 오래 미루지는 않는다.
const SNAPSHOT_MAX_WAIT_MS = 60_000;
// 서버가 받는 이름 붙은 영역의 수. worker/board.ts의 MAX_REGIONS와 같아야 한다.
const MAX_REGIONS = 30;

/** 지워지지 않은 영역(프레임)만 고른다. */
function framesOf(elements: readonly ExcalidrawElement[]): ExcalidrawFrameElement[] {
  return elements.filter((element) => element.type === "frame" && !element.isDeleted) as ExcalidrawFrameElement[];
}

function liveElements(api: ExcalidrawImperativeAPI): NonDeletedExcalidrawElement[] {
  return api.getSceneElements() as NonDeletedExcalidrawElement[];
}

/** 사용자가 무언가를 그리거나 끌고 있는 중인가. 그동안에는 요소를 건드리지 않는다. */
function isBusy(appState: AppState): boolean {
  return Boolean(
    appState.newElement ||
      appState.multiElement ||
      appState.selectedElementsAreBeingDragged ||
      appState.isResizing ||
      appState.isRotating ||
      appState.editingFrame,
  );
}

/** 보드 전체를 한 영역으로 볼 때의 왼쪽 위 좌표. 스냅샷과 에이전트의 그림이 같은 기준을 쓴다. */
export function wholeBoardOrigin(elements: readonly ExcalidrawElement[]): [number, number] {
  if (elements.length === 0) return [0, 0];
  const [minX, minY] = getCommonBounds(elements);
  return [minX - WHOLE_BOARD_PADDING, minY - WHOLE_BOARD_PADDING];
}

// ---- 영역 이름 ---------------------------------------------------------------

/** `#설계 초안`, ` 설계  초안 `을 같은 이름으로 본다. */
export function normalizeRegionName(name: string): string {
  return name.replace(/^#+/, "").trim().replace(/\s+/g, " ").toLowerCase();
}

const RESERVED_NAMES = new Set(["all", "전체"]);

/**
 * 이름이 없는 영역에 순번(1, 2, …)을 붙이고, 겹치거나 예약된 이름은 순번으로 바꾼다.
 * 이름이 서로 달라야 에이전트가 `#이름`으로 하나를 가리킬 수 있다.
 */
export function ensureRegionNames(api: ExcalidrawImperativeAPI): void {
  if (isBusy(api.getAppState())) return;
  const elements = api.getSceneElementsIncludingDeleted();
  const frames = framesOf(elements);
  if (frames.length === 0) return;

  const taken = new Set<string>();
  const toRename: ExcalidrawFrameElement[] = [];
  // 먼저 만들어진 영역이 이름을 지킨다. 요소 배열은 만든 순서대로다.
  for (const frame of frames) {
    const key = frame.name === null ? "" : normalizeRegionName(frame.name);
    if (key === "" || taken.has(key) || RESERVED_NAMES.has(key)) {
      toRename.push(frame);
    } else {
      taken.add(key);
    }
  }
  if (toRename.length === 0) return;

  const renamed = new Map<string, string>();
  let next = 1;
  for (const frame of toRename) {
    while (taken.has(String(next))) next += 1;
    renamed.set(frame.id, String(next));
    taken.add(String(next));
  }
  api.updateScene({
    elements: elements.map((element) =>
      renamed.has(element.id)
        ? newElementWith(element as unknown as ExcalidrawFrameElement, { name: renamed.get(element.id)! })
        : element,
    ),
    captureUpdate: CaptureUpdateAction.NEVER,
  });
}

/**
 * 영역의 이름을 바꾼다. 비었거나 이미 쓰는 이름이면 바꾸지 않고 false를 돌려준다.
 */
export function renameRegion(api: ExcalidrawImperativeAPI, id: string, rawName: string): boolean {
  const name = rawName.replace(/^#+/, "").trim().replace(/\s+/g, " ");
  const key = normalizeRegionName(name);
  if (key === "" || RESERVED_NAMES.has(key)) return false;
  const elements = api.getSceneElementsIncludingDeleted();
  const clash = framesOf(elements).some(
    (frame) => frame.id !== id && frame.name !== null && normalizeRegionName(frame.name) === key,
  );
  if (clash) return false;
  api.updateScene({
    elements: elements.map((element) =>
      element.id === id ? newElementWith(element as unknown as ExcalidrawFrameElement, { name }) : element,
    ),
    captureUpdate: CaptureUpdateAction.IMMEDIATELY,
  });
  return true;
}

export function listRegions(api: ExcalidrawImperativeAPI): RegionInfo[] {
  return framesOf(api.getSceneElements())
    .map((frame) => ({ id: frame.id, name: frame.name ?? "" }))
    .filter((region) => region.name !== "");
}

// ---- 영역 스냅샷 -------------------------------------------------------------

function round(value: number): number {
  return Math.round(value);
}

function describeElements(
  elements: readonly NonDeletedExcalidrawElement[],
  originX: number,
  originY: number,
): RegionElement[] {
  // 도형 안의 글자는 따로 적지 않고, 그 도형의 text로 적는다. 에이전트는 도형의 id로 글자를 고친다.
  const labels = new Map<string, string>();
  for (const element of elements) {
    if (element.type === "text" && element.containerId) labels.set(element.containerId, element.originalText || element.text);
  }
  const described: RegionElement[] = [];
  for (const element of elements) {
    if (element.type === "text" && element.containerId) continue;
    const item: RegionElement = {
      id: element.id,
      type: element.type,
      x: round(element.x - originX),
      y: round(element.y - originY),
      width: round(element.width),
      height: round(element.height),
    };
    if (element.type === "text") {
      item.text = element.text;
      item.fontSize = round(element.fontSize);
    }
    if (element.type === "frame" && element.name) item.text = element.name;
    const label = labels.get(element.id);
    if (label !== undefined) item.text = label;
    if (element.strokeColor && element.strokeColor !== "#1e1e1e") item.color = element.strokeColor;
    if (element.backgroundColor && element.backgroundColor !== "transparent") item.fill = element.backgroundColor;
    if (element.strokeStyle && element.strokeStyle !== "solid") item.strokeStyle = element.strokeStyle;
    if (element.type === "arrow" || element.type === "line") {
      if (element.startBinding) item.from = element.startBinding.elementId;
      if (element.endBinding) item.to = element.endBinding.elementId;
    }
    if (element.customData?.moonpil === "agent") item.agent = true;
    described.push(item);
  }
  return described;
}

async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return btoa(binary);
}

async function imageSize(blob: Blob): Promise<{ width: number; height: number }> {
  const bitmap = await createImageBitmap(blob);
  const size = { width: bitmap.width, height: bitmap.height };
  bitmap.close();
  return size;
}

interface RenderTarget {
  id: string;
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
  elements: NonDeletedExcalidrawElement[];
  frame: ExcalidrawFrameElement | null;
}

/** 영역을 이미지로 그린다. 너무 크면 JPEG로, 그래도 크면 더 작게 다시 그린다. */
async function render(api: ExcalidrawImperativeAPI, target: RenderTarget): Promise<{ blob: Blob; mimeType: string }> {
  const appState = api.getAppState();
  const attempts: Array<{ mimeType: string; side: number; quality?: number }> = [
    { mimeType: "image/png", side: MAX_IMAGE_SIDE },
    { mimeType: "image/jpeg", side: MAX_IMAGE_SIDE, quality: 0.85 },
    { mimeType: "image/jpeg", side: 1024, quality: 0.8 },
    { mimeType: "image/jpeg", side: 768, quality: 0.7 },
  ];
  let last: { blob: Blob; mimeType: string } | null = null;
  for (const attempt of attempts) {
    const blob = await exportToBlob({
      elements: target.elements,
      files: api.getFiles(),
      exportingFrame: target.frame,
      exportPadding: target.frame ? 0 : WHOLE_BOARD_PADDING,
      mimeType: attempt.mimeType,
      quality: attempt.quality,
      appState: {
        exportBackground: true,
        exportWithDarkMode: false,
        viewBackgroundColor: appState.viewBackgroundColor,
      },
      // 영역이 작으면 원래 크기 그대로(좌표 1 = 1픽셀), 크면 긴 변에 맞춰 줄인다.
      getDimensions: (width: number, height: number) => {
        const scale = Math.min(1, attempt.side / Math.max(width, height));
        return { width: Math.round(width * scale), height: Math.round(height * scale), scale };
      },
    });
    last = { blob, mimeType: attempt.mimeType };
    if (blob.size <= MAX_IMAGE_BYTES) break;
  }
  return last!;
}

/**
 * 영역이 바뀔 때마다 이미지와 요소 목록을 서버에 올려 둔다.
 * 에이전트가 영역을 읽는 순간에 이 화면이 꺼져 있어도 되게 하기 위해서다.
 */
export class RegionSnapshots {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private running: Promise<void> | null = null;
  private again = false;
  /** 영역 id → 마지막으로 올린 내용의 지문. */
  private readonly uploaded = new Map<string, string>();
  private pruned = false;
  private stopped = false;
  private warnedTooMany = false;
  /** 마지막으로 본 요소들의 지문과, 올리지 않은 변경이 처음 생긴 시각. */
  private lastSeen = "";
  private pendingSince = 0;

  constructor(
    private readonly code: string,
    private readonly api: ExcalidrawImperativeAPI,
    /** 보드가 가득 차서 영역을 저장하지 못했을 때. */
    private readonly onFull: () => void,
    /** 오늘의 무료 한도를 다 써서 저장하지 못했을 때. 올리지 못한 영역은 다음에 바뀔 때 다시 올린다. */
    private readonly onQuota: () => void,
  ) {}

  /**
   * 화면이 바뀔 때마다 부른다. 요소가 바뀌었으면, 손을 멈추고 SNAPSHOT_QUIET_MS가 지났을 때 올린다.
   * 요소는 그대로이고 선택이나 화면 이동만 바뀐 것이면 기다리는 시간을 늘리지 않는다.
   */
  schedule(): void {
    if (this.stopped) return;
    const seen = String(hashElementsVersion(this.api.getSceneElementsIncludingDeleted()));
    if (seen === this.lastSeen && this.timer) return;
    this.lastSeen = seen;
    const now = Date.now();
    if (this.pendingSince === 0) this.pendingSince = now;
    if (this.timer) clearTimeout(this.timer);
    const wait = Math.max(0, Math.min(SNAPSHOT_QUIET_MS, this.pendingSince + SNAPSHOT_MAX_WAIT_MS - now));
    this.timer = setTimeout(this.whenIdle, wait);
  }

  /** 계속 쓰는 중에 1분이 차도, 획을 긋는 중이면 그 획이 끝날 때까지 미룬다. 그리는 동안 펜이 끊기지 않게 한다. */
  private readonly whenIdle = (): void => {
    if (this.stopped) return;
    if (isBusy(this.api.getAppState())) {
      this.timer = setTimeout(this.whenIdle, 500);
      return;
    }
    void this.runNow();
  };

  stop(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
  }

  /** 지금 바로 올린다. 이미 올리는 중이면 끝난 뒤 한 번 더 돈다. */
  runNow(): Promise<void> {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.pendingSince = 0;
    if (this.running) {
      this.again = true;
      return this.running;
    }
    this.running = this.pass()
      .catch((error) => console.warn("[moonpil] 영역을 올리지 못했다", error))
      .finally(() => {
        this.running = null;
        if (this.again && !this.stopped) {
          this.again = false;
          void this.runNow();
        }
      });
    return this.running;
  }

  private targets(): RenderTarget[] {
    const elements = liveElements(this.api);
    const targets: RenderTarget[] = [];
    // 먼저 만든 영역부터 한도까지만 올린다. 요소 배열은 만든 순서대로다.
    const named = framesOf(elements).filter((frame): frame is ExcalidrawFrameElement & { name: string } => Boolean(frame.name));
    if (named.length > MAX_REGIONS && !this.warnedTooMany) {
      this.warnedTooMany = true;
      this.api.setToast({ message: t("tooManyRegions"), closable: true });
    }
    for (const frame of named.slice(0, MAX_REGIONS)) {
      const overlapping: NonDeletedExcalidrawElement[] = elementsOverlappingBBox({
        elements,
        bounds: frame,
        type: "overlap",
      });
      const inside = overlapping.filter((element) => element.id !== frame.id && element.type !== "frame");
      targets.push({
        id: frame.id,
        name: frame.name,
        x: frame.x,
        y: frame.y,
        width: frame.width,
        height: frame.height,
        elements: inside,
        frame,
      });
    }
    if (elements.length > 0) {
      const [minX, minY, maxX, maxY] = getCommonBounds(elements);
      targets.push({
        id: WHOLE_BOARD_ID,
        name: WHOLE_BOARD_ID,
        x: minX - WHOLE_BOARD_PADDING,
        y: minY - WHOLE_BOARD_PADDING,
        width: maxX - minX + WHOLE_BOARD_PADDING * 2,
        height: maxY - minY + WHOLE_BOARD_PADDING * 2,
        elements,
        frame: null,
      });
    }
    return targets;
  }

  private async pass(): Promise<void> {
    const takenAt = Date.now();
    const targets = this.targets();
    for (const target of targets) {
      const fingerprint = [
        target.name,
        round(target.x),
        round(target.y),
        round(target.width),
        round(target.height),
        hashElementsVersion(target.elements),
      ].join(":");
      if (this.uploaded.get(target.id) === fingerprint) continue;

      const { blob, mimeType } = await render(this.api, target);
      const size = await imageSize(blob);
      const snapshot: RegionSnapshot = {
        takenAt,
        id: target.id,
        name: target.name,
        x: round(target.x),
        y: round(target.y),
        width: round(target.width),
        height: round(target.height),
        imageWidth: size.width,
        imageHeight: size.height,
        mimeType,
        image: await blobToBase64(blob),
        elements: describeElements(target.elements, target.x, target.y),
      };
      const response = await fetch(`/api/boards/${this.code}/regions/${encodeURIComponent(target.id)}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(snapshot),
      });
      if (await isQuotaResponse(response)) {
        this.onQuota();
        return;
      }
      if (response.status === 413 || response.status === 409) {
        // 보드가 가득 찼다. 같은 내용을 다시 올려도 받지 않으므로, 영역이 바뀔 때까지 올리지 않는다.
        if (response.status === 413) this.onFull();
        this.uploaded.set(target.id, fingerprint);
        continue;
      }
      if (!response.ok) throw new Error(`영역 올리기 실패: ${response.status}`);
      this.uploaded.set(target.id, fingerprint);
    }

    // 화면에 없는 영역은 서버에서도 지운다. 화면을 연 뒤 첫 번째에는 이전 화면이
    // 남긴 것까지 정리하도록 항상 보낸다.
    const present = targets.map((target) => target.id);
    const gone = [...this.uploaded.keys()].filter((id) => !present.includes(id));
    if (gone.length > 0 || !this.pruned) {
      const response = await fetch(`/api/boards/${this.code}/regions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ present }),
      });
      if (!response.ok) throw new Error(`영역 정리 실패: ${response.status}`);
      for (const id of gone) this.uploaded.delete(id);
      this.pruned = true;
    }
  }
}
