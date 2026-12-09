import { DurableObject } from "cloudflare:workers";
import type { Env } from "./index";
import { json } from "./http";

/** 보드에 저장하는 요소 하나. Excalidraw 요소를 그대로 담고, 병합에 쓰는 값만 꺼내 본다. */
interface StoredElement {
  id: string;
  version: number;
  versionNonce: number;
  [key: string]: unknown;
}

type ClientMessage = { type: "elements"; elements: unknown[] };

type ServerMessage =
  | { type: "elements"; elements: StoredElement[] }
  | { type: "ready" };

// 웹소켓 메시지 하나의 크기를 이 정도로 끊는다 (플랫폼 한도보다 충분히 작게).
const MESSAGE_CHUNK_CHARS = 200_000;
// 요소 하나의 JSON 길이 한도. 긴 필기 한 획도 이 안에 들어온다.
const MAX_ELEMENT_CHARS = 1_000_000;

/**
 * 보드 하나 = Durable Object 하나.
 * 요소를 SQLite에 하나씩 저장하고, 열려 있는 화면들과 웹소켓으로 주고받는다.
 */
export class Board extends DurableObject<Env> {
  private readonly sql: SqlStorage;
  private created: boolean | null = null;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
  }

  // ---- 보드의 존재 ---------------------------------------------------------

  /** 없는 코드로 들어온 요청이 저장소를 만들지 않도록, 표가 있는지만 본다. */
  private exists(): boolean {
    if (this.created === null) {
      const rows = this.sql
        .exec("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'meta'")
        .toArray();
      this.created = rows.length > 0;
    }
    return this.created;
  }

  private init(): void {
    this.sql.exec(
      "CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)",
    );
    this.sql.exec(
      `CREATE TABLE IF NOT EXISTS elements (
         id TEXT PRIMARY KEY,
         version INTEGER NOT NULL,
         nonce INTEGER NOT NULL,
         json TEXT NOT NULL
       )`,
    );
    this.sql.exec(
      "INSERT OR IGNORE INTO meta (key, value) VALUES ('createdAt', ?)",
      String(Date.now()),
    );
    this.created = true;
  }

  // ---- 요청 처리 -----------------------------------------------------------

  async fetch(request: Request): Promise<Response> {
    const path = new URL(request.url).pathname;

    if (path === "/init" && request.method === "POST") {
      this.init();
      return json({ ok: true }, 201);
    }

    if (!this.exists()) {
      return json({ error: "board_not_found" }, 404);
    }

    if (path === "/" && request.method === "GET") {
      return json({ ok: true });
    }

    if (path === "/ws") {
      if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
        return json({ error: "websocket_expected" }, 426);
      }
      const pair = new WebSocketPair();
      this.ctx.acceptWebSocket(pair[1]);
      this.sendAllElements(pair[1]);
      return new Response(null, { status: 101, webSocket: pair[0] });
    }

    return json({ error: "not_found" }, 404);
  }

  // ---- 웹소켓 --------------------------------------------------------------

  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer): Promise<void> {
    if (typeof raw !== "string") return;
    let message: ClientMessage;
    try {
      message = JSON.parse(raw);
    } catch {
      return;
    }
    if (message?.type === "elements" && Array.isArray(message.elements)) {
      const accepted = this.mergeElements(message.elements);
      if (accepted.length > 0) {
        this.broadcastElements(accepted, ws);
      }
    }
  }

  async webSocketClose(ws: WebSocket, code: number): Promise<void> {
    try {
      // 1005, 1006 같은 예약된 코드는 그대로 돌려보낼 수 없다.
      ws.close(code === 1005 || code === 1006 ? 1000 : code);
    } catch {
      // 이미 닫힌 소켓이다.
    }
  }

  private send(ws: WebSocket, message: ServerMessage): void {
    try {
      ws.send(JSON.stringify(message));
    } catch {
      // 끊어진 소켓이다. 다시 연결되면 전체를 새로 받는다.
    }
  }

  /** 요소 묶음을 크기에 맞춰 여러 메시지로 나눠 보낸다. */
  private sendElements(targets: WebSocket[], elementJsons: string[]): void {
    let batch: string[] = [];
    let size = 0;
    const flush = () => {
      if (batch.length === 0) return;
      const payload = `{"type":"elements","elements":[${batch.join(",")}]}`;
      for (const ws of targets) {
        try {
          ws.send(payload);
        } catch {
          // 끊어진 소켓이다.
        }
      }
      batch = [];
      size = 0;
    };
    for (const elementJson of elementJsons) {
      if (size > 0 && size + elementJson.length > MESSAGE_CHUNK_CHARS) flush();
      batch.push(elementJson);
      size += elementJson.length;
    }
    flush();
  }

  private sendAllElements(ws: WebSocket): void {
    const jsons: string[] = [];
    for (const row of this.sql.exec("SELECT json FROM elements")) {
      jsons.push(row.json as string);
    }
    this.sendElements([ws], jsons);
    this.send(ws, { type: "ready" });
  }

  private broadcastElements(elements: StoredElement[], except?: WebSocket): void {
    const targets = this.ctx.getWebSockets().filter((ws) => ws !== except);
    if (targets.length === 0) return;
    this.sendElements(
      targets,
      elements.map((element) => JSON.stringify(element)),
    );
  }

  // ---- 요소 병합 -----------------------------------------------------------

  /**
   * 들어온 요소 중 저장된 것보다 새로운 것만 받아들인다.
   * 규칙은 Excalidraw와 같다: version이 큰 쪽, 같으면 versionNonce가 작은 쪽이 이긴다.
   */
  private mergeElements(incoming: unknown[]): StoredElement[] {
    const accepted: StoredElement[] = [];
    for (const candidate of incoming) {
      if (!isStoredElement(candidate)) continue;
      const elementJson = JSON.stringify(candidate);
      if (elementJson.length > MAX_ELEMENT_CHARS) continue;

      const current = this.sql
        .exec("SELECT version, nonce FROM elements WHERE id = ?", candidate.id)
        .toArray()[0] as { version: number; nonce: number } | undefined;
      const newer =
        !current ||
        candidate.version > current.version ||
        (candidate.version === current.version && candidate.versionNonce < current.nonce);
      if (!newer) continue;

      this.sql.exec(
        "INSERT OR REPLACE INTO elements (id, version, nonce, json) VALUES (?, ?, ?, ?)",
        candidate.id,
        candidate.version,
        candidate.versionNonce,
        elementJson,
      );
      accepted.push(candidate);
    }
    return accepted;
  }
}

function isStoredElement(value: unknown): value is StoredElement {
  if (typeof value !== "object" || value === null) return false;
  const element = value as Record<string, unknown>;
  return (
    typeof element.id === "string" &&
    element.id.length > 0 &&
    element.id.length <= 100 &&
    Number.isSafeInteger(element.version) &&
    Number.isSafeInteger(element.versionNonce) &&
    typeof element.type === "string"
  );
}
