import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { DrawReply, DrawRequest } from "./agentDraw";

import { isQuotaResponse } from "./quota";

export type SyncStatus = "connecting" | "connected" | "offline" | "expired";

interface Handlers {
  /** 서버에서 온 요소. 화면의 요소와 합쳐야 한다. */
  onRemote(elements: ExcalidrawElement[]): void;
  onStatus(status: SyncStatus): void;
  /** 보드가 가득 차서 서버가 일부 변경을 저장하지 않았다. */
  onBoardFull(): void;
  /** 오늘의 무료 한도를 다 써서 서버가 저장하지 못하거나 연결을 받지 않는다. 다시 연결되면 풀린다. */
  onQuota(): void;
  /** 보드가 서버에서 지워질 시각이 정해지거나 늦춰졌다. */
  onExpiry(expiresAt: number): void;
  /** 에이전트가 영역을 읽으려 한다. 지금 화면을 서버에 올린 뒤 끝난다. */
  onSnapshotRequest(): Promise<void>;
  /** 에이전트가 보낸 도형을 그린다. */
  onDraw(request: DrawRequest): DrawReply | Promise<DrawReply>;
}

type ServerMessage =
  | { type: "elements"; elements: ExcalidrawElement[] }
  | { type: "ready" }
  | { type: "expiry"; expiresAt: number }
  | { type: "rejected"; ids: string[]; reason: "full" | "rate" | "quota" }
  | { type: "snapshot-request"; id: string }
  | ({ type: "draw" } & DrawRequest);

const FLUSH_DELAY_MS = 300;
const FLUSH_MAX_WAIT_MS = 2000;
const MESSAGE_CHUNK_CHARS = 200_000;
const RETRY_MAX_MS = 10_000;
// 서버가 이 화면이 살아 있는지 알 수 있게 주기적으로 ping을 보낸다 (worker/board.ts의 VIEWER_SILENCE_MS).
const PING_EVERY_MS = 15_000;
// ping을 보내고 이만큼 지나도 답이 없으면 연결이 죽은 것으로 본다.
const PONG_GRACE_MS = 10_000;
// 서버가 만료로 보드를 지우며 닫을 때의 코드 (worker/board.ts의 CLOSE_EXPIRED).
const CLOSE_EXPIRED = 4404;
// 너무 자주 보내 서버가 거절한 것을 다시 보내기까지 기다리는 시간.
const RATE_RETRY_MS = 2000;
// 무료 한도를 다 썼을 때 다시 연결해 보는 간격. 한도는 하루에 한 번(UTC 0시) 풀리므로 자주 볼 필요가 없다.
const QUOTA_RETRY_MS = 5 * 60_000;

/**
 * 보드 화면과 서버를 웹소켓으로 잇는다.
 * 화면에서 바뀐 요소만 골라 보내고, 서버에서 온 요소는 onRemote로 넘긴다.
 */
export class BoardSync {
  private ws: WebSocket | null = null;
  private stopped = false;
  private ready = false;
  private retries = 0;
  /** 무료 한도를 다 써서 연결이 거절되고 있다. 다시 연결될 때까지 매번 확인한다. */
  private quota = false;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private lastPong = 0;
  private lastPing = 0;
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
    window.addEventListener("pagehide", this.onPageHide);
    window.addEventListener("pageshow", this.onPageShow);
    document.addEventListener("visibilitychange", this.onVisibility);
    this.pingTimer = setInterval(this.ping, PING_EVERY_MS);
    this.connect();
  }

  stop(): void {
    this.stopped = true;
    this.flushNow();
    window.removeEventListener("pagehide", this.onPageHide);
    window.removeEventListener("pageshow", this.onPageShow);
    document.removeEventListener("visibilitychange", this.onVisibility);
    if (this.retryTimer) clearTimeout(this.retryTimer);
    if (this.flushTimer) clearTimeout(this.flushTimer);
    if (this.pingTimer) clearInterval(this.pingTimer);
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

    this.lastPong = Date.now();
    this.lastPing = 0;

    ws.onmessage = (event) => {
      if (ws !== this.ws || typeof event.data !== "string") return;
      if (event.data === "pong") {
        this.lastPong = Date.now();
        return;
      }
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
        this.quota = false;
        this.handlers.onStatus("connected");
        // 끊겨 있는 동안 그린 것, 서버에 아직 없는 것을 모두 보낸다.
        this.pending.clear();
        this.localChanged(this.getLocal());
      } else if (message.type === "rejected" && Array.isArray(message.ids)) {
        if (message.reason === "quota") {
          // 무료 한도를 다 써서 저장하지 못했다. 보낸 적 없는 것으로 되돌려, 다음 변경이나 다시 연결할 때 함께 보낸다.
          for (const id of message.ids) this.serverVersions.delete(id);
          this.handlers.onQuota();
        } else if (message.reason === "rate") {
          // 서버가 잠깐 받지 않았다. 보낸 적 없는 것으로 되돌려 두었다가 다시 보낸다.
          for (const id of message.ids) this.serverVersions.delete(id);
          setTimeout(() => {
            if (!this.stopped) this.localChanged(this.getLocal());
          }, RATE_RETRY_MS);
        } else {
          // 가득 찬 보드다. 같은 내용을 다시 보내도 받지 않으므로, 그 요소가 다시 바뀔 때까지 보내지 않는다.
          // 다시 연결하면 서버에 없는 것을 모두 다시 보내므로 그때 다시 시도된다.
          this.handlers.onBoardFull();
        }
      } else if (message.type === "expiry") {
        if (typeof message.expiresAt === "number") this.handlers.onExpiry(message.expiresAt);
      } else if (message.type === "snapshot-request") {
        const { id } = message;
        // 먼저 요소를 보내고, 영역 이미지를 올린 뒤에 끝났다고 알린다.
        this.flushNow();
        void this.handlers
          .onSnapshotRequest()
          .catch(() => undefined)
          .then(() => this.sendMessage(ws, { type: "snapshot-done", id }));
      } else if (message.type === "draw") {
        const { type: _type, ...request } = message;
        void Promise.resolve()
          .then(() => this.handlers.onDraw({ ...request, origin: request.origin ?? null }))
          .catch((error): DrawReply => ({ error: String(error) }))
          .then((reply) => {
            // 그린 도형을 서버에 바로 반영한 뒤 답한다.
            this.localChanged(this.getLocal());
            this.flushNow();
            this.sendMessage(ws, { type: "draw-done", id: message.id, ...reply });
          });
      }
    };

    ws.onclose = (event) => {
      if (ws !== this.ws) return;
      this.ws = null;
      this.ready = false;
      if (this.stopped) return;
      if (event.code === CLOSE_EXPIRED) {
        this.expire();
        return;
      }
      this.handlers.onStatus("offline");
      const delay = Math.min(RETRY_MAX_MS, 500 * 2 ** this.retries);
      this.retries += 1;
      this.retryTimer = setTimeout(() => void this.reconnect(), delay);
    };

    ws.onerror = () => ws.close();
  }

  /**
   * 끊긴 뒤 다시 잇는다. 화면이 잠든 사이에 보드가 만료되었으면 웹소켓은 이유 없이 실패하므로,
   * 처음 몇 번과 그 뒤 가끔은 보드가 아직 있는지 먼저 물어본다.
   */
  private async reconnect(): Promise<void> {
    if (this.stopped) return;
    if (this.quota || this.retries <= 2 || this.retries % 5 === 0) {
      try {
        const response = await fetch(`/api/boards/${this.code}`);
        if (response.status === 404) {
          this.expire();
          return;
        }
        if (await isQuotaResponse(response)) {
          // 오늘의 무료 한도를 다 썼다. 화면의 내용은 그대로 두고, 가끔 다시 확인한다.
          this.quota = true;
          this.handlers.onQuota();
          if (!this.stopped) this.retryTimer = setTimeout(() => void this.reconnect(), QUOTA_RETRY_MS);
          return;
        }
      } catch {
        // 네트워크가 없다. 그냥 다시 시도한다.
      }
    }
    if (!this.stopped) this.connect();
  }

  /** 보드가 서버에서 지워졌다. 다시 잇지 않는다. 화면의 내용은 그대로 두어 내보낼 수 있게 한다. */
  private expire(): void {
    this.stopped = true;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    if (this.flushTimer) clearTimeout(this.flushTimer);
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.ws = null;
    this.handlers.onStatus("expired");
  }

  private sendMessage(ws: WebSocket, message: unknown): void {
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(message));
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
    if (document.visibilityState === "hidden") {
      this.flushNow();
    } else {
      // 잠들었다 깨어났으면 연결이 살아 있는지 바로 확인한다.
      this.ping();
    }
  };

  /** 화면을 떠날 때는 연결을 닫아서, 서버가 이 화면이 없다는 것을 바로 알게 한다. */
  private readonly onPageHide = (): void => {
    this.flushNow();
    this.ws?.close();
  };

  /** 뒤로 가기로 돌아온 화면은 연결이 닫혀 있으므로 다시 잇는다. */
  private readonly onPageShow = (event: PageTransitionEvent): void => {
    if (event.persisted && !this.ws && !this.stopped) {
      if (this.retryTimer) clearTimeout(this.retryTimer);
      this.connect();
    }
  };

  private readonly ping = (): void => {
    const ws = this.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    const now = Date.now();
    // 지난번 ping에 답이 없었는지 본다. 브라우저가 가려진 탭의 타이머를 늦춰도
    // "보낸 ping에 답이 왔는가"는 달라지지 않으므로 오판하지 않는다.
    if (this.lastPing > this.lastPong && now - this.lastPing > PONG_GRACE_MS) {
      // 닫으면 onclose가 다시 연결한다.
      ws.close();
      return;
    }
    this.lastPing = now;
    ws.send("ping");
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
