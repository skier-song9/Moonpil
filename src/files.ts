import { CaptureUpdateAction, convertToExcalidrawElements, loadFromBlob, viewportCoordsToSceneCoords } from "@excalidraw/excalidraw";
import type { ExcalidrawElement, FileId } from "@excalidraw/excalidraw/element/types";
import type { ExcalidrawElementSkeleton } from "@excalidraw/excalidraw/data/transform";
import type { BinaryFileData, BinaryFiles, DataURL, ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { t } from "./i18n";
import { isQuotaResponse } from "./quota";

// 서버가 한 행에 담을 수 있는 크기에 맞춘 한도 (data URL의 글자 수).
const MAX_DATA_URL_CHARS = 1_800_000;
// 보드에 넣는 이미지의 긴 변. 이보다 크면 줄인다.
const MAX_IMAGE_SIDE = 1600;
const FETCH_RETRIES = 5;

// ---- 이미지 다듬기 -------------------------------------------------------------

function loadImage(source: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("이미지를 읽지 못했다"));
    image.src = source;
  });
}

function readAsDataURL(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

interface PreparedImage {
  dataURL: string;
  mimeType: "image/png" | "image/jpeg";
  width: number;
  height: number;
}

/**
 * 이미지를 보드에 넣을 수 있는 크기로 다듬는다.
 * 긴 변을 줄이고, 그래도 크면 JPEG로 바꾸고, 그래도 크면 더 줄인다.
 */
async function prepareImage(source: string, preferJpeg: boolean): Promise<PreparedImage> {
  const image = await loadImage(source);
  const naturalWidth = image.naturalWidth || image.width;
  const naturalHeight = image.naturalHeight || image.height;
  if (!naturalWidth || !naturalHeight) throw new Error("이미지의 크기를 알 수 없다");

  let side = MAX_IMAGE_SIDE;
  let jpeg = preferJpeg;
  for (let attempt = 0; attempt < 6; attempt++) {
    const scale = Math.min(1, side / Math.max(naturalWidth, naturalHeight));
    const width = Math.max(1, Math.round(naturalWidth * scale));
    const height = Math.max(1, Math.round(naturalHeight * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("캔버스를 쓸 수 없다");
    if (jpeg) {
      // JPEG에는 투명이 없으므로 흰 바탕을 깐다.
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, width, height);
    }
    context.drawImage(image, 0, 0, width, height);
    const dataURL = jpeg ? canvas.toDataURL("image/jpeg", 0.85) : canvas.toDataURL("image/png");
    if (dataURL.length <= MAX_DATA_URL_CHARS) {
      return { dataURL, mimeType: jpeg ? "image/jpeg" : "image/png", width, height };
    }
    if (!jpeg) {
      jpeg = true;
    } else {
      side = Math.round(side * 0.7);
    }
  }
  throw new Error("이미지가 너무 크다");
}

function randomFileId(): FileId {
  const bytes = crypto.getRandomValues(new Uint8Array(20));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("") as FileId;
}

// ---- 열기 ----------------------------------------------------------------------

function looksLikeImage(file: File): boolean {
  return file.type.startsWith("image/") || /\.(png|jpe?g|gif|webp|svg|bmp|avif|heic|heif)$/i.test(file.name);
}

/** 이미지 파일을 지금 보고 있는 화면 가운데에 넣는다. */
async function insertImage(api: ExcalidrawImperativeAPI, file: File): Promise<void> {
  const source = await readAsDataURL(file);
  const prepared = await prepareImage(source, file.type === "image/jpeg" || /\.jpe?g$/i.test(file.name));
  const fileId = randomFileId();
  api.addFiles([
    { id: fileId, mimeType: prepared.mimeType, dataURL: prepared.dataURL as DataURL, created: Date.now() },
  ]);

  // 화면의 60% 안에 들어오게 놓는다.
  const appState = api.getAppState();
  const zoom = appState.zoom.value;
  const viewWidth = appState.width / zoom;
  const viewHeight = appState.height / zoom;
  const fit = Math.min(1, (viewWidth * 0.6) / prepared.width, (viewHeight * 0.6) / prepared.height);
  const width = prepared.width * fit;
  const height = prepared.height * fit;
  const center = viewportCoordsToSceneCoords(
    { clientX: appState.offsetLeft + appState.width / 2, clientY: appState.offsetTop + appState.height / 2 },
    appState,
  );
  const [element] = convertToExcalidrawElements([
    {
      type: "image",
      x: center.x - width / 2,
      y: center.y - height / 2,
      width,
      height,
      fileId,
      status: "saved",
    } as ExcalidrawElementSkeleton,
  ]);
  api.setActiveTool({ type: "selection" });
  api.updateScene({
    elements: [...api.getSceneElementsIncludingDeleted(), element],
    appState: { selectedElementIds: { [element.id]: true } },
    captureUpdate: CaptureUpdateAction.IMMEDIATELY,
  });
}

/** 보드의 내용을 불러온 파일의 내용으로 바꾼다. */
function replaceScene(
  api: ExcalidrawImperativeAPI,
  loaded: readonly ExcalidrawElement[],
  files: BinaryFiles,
): void {
  const current = api.getSceneElementsIncludingDeleted();
  const incoming = new Map(loaded.map((element) => [element.id, element]));
  const next: ExcalidrawElement[] = [];
  for (const element of current) {
    const replacement = incoming.get(element.id);
    if (replacement) {
      // 같은 id가 이미 있으면 불러온 쪽이 이기도록 version을 올린다.
      incoming.delete(element.id);
      next.push({
        ...replacement,
        version: Math.max(replacement.version, element.version) + 1,
        versionNonce: Math.floor(Math.random() * 2 ** 31),
        updated: Date.now(),
      });
    } else if (element.isDeleted) {
      next.push(element);
    } else {
      // 그냥 빼면 서버에 남아 되살아난다. 지워졌다고 표시해서 서버에도 전한다.
      next.push({
        ...element,
        isDeleted: true,
        version: element.version + 1,
        versionNonce: Math.floor(Math.random() * 2 ** 31),
        updated: Date.now(),
      });
    }
  }
  next.push(...incoming.values());
  api.addFiles(Object.values(files));
  api.updateScene({ elements: next, captureUpdate: CaptureUpdateAction.IMMEDIATELY });
  api.scrollToContent(undefined, { fitToContent: true });
}

/**
 * 메뉴의 "열기". 이미지면 보드에 넣고, 보드를 저장한 파일이면 보드의 내용을 그것으로 바꾼다.
 */
export async function openFile(api: ExcalidrawImperativeAPI, file: File): Promise<void> {
  let scene: Awaited<ReturnType<typeof loadFromBlob>> | null = null;
  try {
    scene = await loadFromBlob(file, null, null);
  } catch {
    // 보드를 저장한 파일이 아니다. 아래에서 이미지인지 본다.
  }

  if (scene) {
    const hasContent = api.getSceneElements().length > 0;
    if (hasContent && !window.confirm(t("openConfirm"))) return;
    replaceScene(api, scene.elements, scene.files);
    return;
  }

  if (!looksLikeImage(file)) {
    api.setToast({ message: t("openUnsupported"), closable: true });
    return;
  }
  try {
    await insertImage(api, file);
  } catch {
    api.setToast({ message: t("openImageFailed"), closable: true });
  }
}

// ---- 서버와 이미지 파일 주고받기 -------------------------------------------------

interface StoredFile {
  id: string;
  mimeType: string;
  dataURL: string;
  created: number;
}

/**
 * 보드에 놓인 이미지의 파일을 서버에 올리고, 서버에만 있는 파일은 받아 온다.
 * 요소(위치, 크기)는 웹소켓으로 가고, 파일(그림 자체)은 크기 때문에 이쪽으로 따로 간다.
 */
export class BoardFiles {
  private readonly onServer = new Set<string>();
  private readonly busy = new Set<string>();
  private readonly fetchAttempts = new Map<string, number>();
  private stopped = false;

  constructor(
    private readonly code: string,
    private readonly api: ExcalidrawImperativeAPI,
    /** 보드가 가득 차서 이미지를 저장하지 못했을 때. */
    private readonly onFull: () => void,
    /** 오늘의 무료 한도를 다 써서 저장하지 못했을 때. 올리지 못한 것은 화면이 다음에 바뀔 때 다시 올린다. */
    private readonly onQuota: () => void,
  ) {}

  stop(): void {
    this.stopped = true;
  }

  /** 화면이 바뀔 때마다 부른다. 올릴 파일과 받아 올 파일을 찾는다. */
  sync(elements: readonly ExcalidrawElement[], files: BinaryFiles): void {
    if (this.stopped) return;
    for (const element of elements) {
      if (element.type !== "image" || element.isDeleted || !element.fileId) continue;
      const id = element.fileId;
      if (this.onServer.has(id) || this.busy.has(id)) continue;
      const local = files[id];
      if (local) {
        void this.upload(local);
      } else {
        void this.download(id);
      }
    }
  }

  private url(id: string): string {
    return `/api/boards/${this.code}/files/${encodeURIComponent(id)}`;
  }

  private async upload(file: BinaryFileData): Promise<void> {
    this.busy.add(file.id);
    try {
      let dataURL: string = file.dataURL;
      let mimeType: string = file.mimeType;
      if (dataURL.length > MAX_DATA_URL_CHARS) {
        // Excalidraw의 이미지 도구나 붙여넣기로 들어온 큰 그림은 서버에 올릴 때 줄인다.
        const prepared = await prepareImage(dataURL, mimeType === "image/jpeg");
        dataURL = prepared.dataURL;
        mimeType = prepared.mimeType;
      }
      const response = await fetch(this.url(file.id), {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mimeType, dataURL, created: file.created }),
      });
      if (response.ok) {
        this.onServer.add(file.id);
      } else if (await isQuotaResponse(response)) {
        this.onQuota();
      } else if (response.status === 409) {
        this.api.setToast({ message: t("tooManyImages"), closable: true });
        // 다시 시도해도 같은 답이므로 이번 화면에서는 더 올리지 않는다.
        this.onServer.add(file.id);
      } else if (response.status === 413) {
        this.onFull();
        this.onServer.add(file.id);
      } else if (response.status === 429) {
        // 한꺼번에 많이 올려서 서버가 잠깐 받지 않았다. 조금 뒤 다시 올린다.
        setTimeout(() => this.sync(this.api.getSceneElements(), this.api.getFiles()), 2000);
      }
    } catch (error) {
      console.warn("[moonpil] 이미지를 올리지 못했다", error);
    } finally {
      this.busy.delete(file.id);
    }
  }

  private async download(id: string): Promise<void> {
    const attempts = this.fetchAttempts.get(id) ?? 0;
    if (attempts >= FETCH_RETRIES) return;
    this.fetchAttempts.set(id, attempts + 1);
    this.busy.add(id);
    let retry = false;
    try {
      const response = await fetch(this.url(id));
      if (response.ok) {
        const stored = (await response.json()) as StoredFile;
        this.onServer.add(id);
        if (!this.stopped) {
          this.api.addFiles([
            {
              id: stored.id as FileId,
              mimeType: stored.mimeType as BinaryFileData["mimeType"],
              dataURL: stored.dataURL as DataURL,
              created: stored.created,
            },
          ]);
        }
      } else {
        // 다른 화면이 아직 올리는 중일 수 있다.
        retry = response.status === 404;
      }
    } catch {
      retry = true;
    } finally {
      this.busy.delete(id);
    }
    if (retry && !this.stopped) {
      setTimeout(() => this.sync(this.api.getSceneElements(), this.api.getFiles()), 2000);
    }
  }
}
