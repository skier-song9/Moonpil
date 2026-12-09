import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";

export type SyncStatus = "connecting" | "connected" | "offline";

interface Handlers {
  /** 서버에서 온 요소. 화면의 요소와 합쳐야 한다. */
  onRemote(elements: ExcalidrawElement[]): void;
  onStatus(status: SyncStatus): void;
}

type ServerMessage =
  | { type: "elements"; elements: ExcalidrawElement[] }
  | { type: "ready" };

const FLUSH_DELAY_MS = 300;
const FLUSH_MAX_WAIT_MS = 2000;
const MESSAGE_CHUNK_CHARS = 200_000;
const RETRY_MAX_MS = 10_000;

/**
 * 보드 화면과 서버를 웹소켓으로 잇는다.
 * 화면에서 바뀐 요소만 골라 보내고, 서버에서 온 요소는 onRemote로 넘긴다.
 */
export class BoardSync {
  private ws: WebSocket | null = null;
  private stopped = false;
  private ready = false;
  private retries = 0;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingSince = 0;
  /** 서버가 알고 있는 요소별 version. 이것과 다른 요소만 보낸다. */
  private readonly serverVersions = new Map<string, number>();
  private readonly pending = new Map<string, ExcalidrawElement>();
  private getLocal: () => readonly ExcalidrawElement[] = () => [];

  constructor(
    private readonly code: string,
    private readonly handlers: Handlers,
  ) {}

  start(getLocal: () => readonly ExcalidrawElement[]): void {
    this.getLocal = getLocal;
    window.addEventListener("pagehide", this.flushNow);
    document.addEventListener("visibilitychange", this.onVisibility);
    this.connect();
  }

  stop(): void {
    this.stopped = true;
    this.flushNow();
    window.removeEventListener("pagehide", this.flushNow);
    document.removeEventListener("visibilitychange", this.onVisibility);
    if (this.retryTimer) clearTimeout(this.retryTimer);
    if (this.flushTimer) clearTimeout(this.flushTimer);
    this.ws?.close();
    this.ws = null;
  }

  /** 화면의 요소가 바뀔 때마다 부른다. 매우 자주 불리므로 가볍게 유지한다. */
  localChanged(elements: readonly ExcalidrawElement[]): void {
    let changed = false;
    for (const element of elements) {
      if (this.serverVersions.get(element.id) !== element.version) {
        this.pending.set(element.id, element);
        changed = true;
      }
    }
    if (changed) this.scheduleFlush();
  }

  // ---- 연결 ----------------------------------------------------------------

  private connect(): void {
    if (this.stopped) return;
    this.handlers.onStatus(this.retries === 0 ? "connecting" : "offline");
    const protocol = location.protocol === "https:" ? "wss:" : "ws:";
    const ws = new WebSocket(`${protocol}//${location.host}/api/boards/${this.code}/ws`);
    this.ws = ws;
    this.ready = false;
    // 새 연결에서는 서버가 전체를 다시 보내 준다.
    this.serverVersions.clear();

    ws.onmessage = (event) => {
      if (ws !== this.ws || typeof event.data !== "string") return;
      let message: ServerMessage;
      try {
        message = JSON.parse(event.data);
      } catch {
        return;
      }
      if (message.type === "elements") {
        for (const element of message.elements) {
          this.serverVersions.set(element.id, element.version);
        }
        this.handlers.onRemote(message.elements);
      } else if (message.type === "ready") {
        this.ready = true;
        this.retries = 0;
        this.handlers.onStatus("connected");
        // 끊겨 있는 동안 그린 것, 서버에 아직 없는 것을 모두 보낸다.
        this.pending.clear();
        this.localChanged(this.getLocal());
      }
    };

    ws.onclose = () => {
      if (ws !== this.ws) return;
      this.ws = null;
      this.ready = false;
      if (this.stopped) return;
      this.handlers.onStatus("offline");
      const delay = Math.min(RETRY_MAX_MS, 500 * 2 ** this.retries);
      this.retries += 1;
      this.retryTimer = setTimeout(() => this.connect(), delay);
    };

    ws.onerror = () => ws.close();
  }

  // ---- 보내기 --------------------------------------------------------------

  private scheduleFlush(): void {
    const now = Date.now();
    if (this.pendingSince === 0) this.pendingSince = now;
    if (this.flushTimer) clearTimeout(this.flushTimer);
    // 그리는 동안에는 미루되, 너무 오래 미루지는 않는다.
    const wait = Math.max(0, Math.min(FLUSH_DELAY_MS, this.pendingSince + FLUSH_MAX_WAIT_MS - now));
    this.flushTimer = setTimeout(this.flushNow, wait);
  }

  private readonly onVisibility = (): void => {
    if (document.visibilityState === "hidden") this.flushNow();
  };

  private readonly flushNow = (): void => {
    if (this.flushTimer) clearTimeout(this.flushTimer);
    this.flushTimer = null;
    this.pendingSince = 0;
    const ws = this.ws;
    // 연결이 없으면 pending에 그대로 둔다. 다시 연결되면 ready에서 전부 다시 고른다.
    if (!ws || !this.ready || ws.readyState !== WebSocket.OPEN) return;

    let batch: string[] = [];
    let size = 0;
    const send = () => {
      if (batch.length === 0) return;
      ws.send(`{"type":"elements","elements":[${batch.join(",")}]}`);
      batch = [];
      size = 0;
    };
    for (const element of this.pending.values()) {
      if (this.serverVersions.get(element.id) === element.version) continue;
      const elementJson = JSON.stringify(element);
      if (size > 0 && size + elementJson.length > MESSAGE_CHUNK_CHARS) send();
      batch.push(elementJson);
      size += elementJson.length;
      this.serverVersions.set(element.id, element.version);
    }
    send();
    this.pending.clear();
  };
}
