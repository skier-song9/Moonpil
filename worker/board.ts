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

// 영역 하나를 올리는 요청의 본문 한도. 이미지(base64)와 요소 목록이 들어간다.
const MAX_SNAPSHOT_CHARS = 1_900_000;
const MAX_IMAGE_CHARS = 1_700_000;
const MAX_REGION_ELEMENTS = 5_000;
const MAX_REGIONS = 200;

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
}

/** 화면이 올려 둔 영역 하나. 이미지를 뺀 부분이다. */
export interface RegionMeta {
  id: string;
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
  imageWidth: number;
  imageHeight: number;
  elements: RegionElement[];
}

export interface RegionSnapshot extends RegionMeta {
  mimeType: string;
  image: string;
}

export interface RegionSummary {
  id: string;
  name: string;
  width: number;
  height: number;
  elementCount: number;
  updatedAt: number;
}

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
      // 이미 있는 보드라면, 나중에 추가된 표가 빠져 있지 않게 맞춘다.
      if (this.created) this.ensureSchema();
    }
    return this.created;
  }

  private ensureSchema(): void {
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
      `CREATE TABLE IF NOT EXISTS regions (
         id TEXT PRIMARY KEY,
         name TEXT NOT NULL,
         meta TEXT NOT NULL,
         mime TEXT NOT NULL,
         image TEXT NOT NULL,
         updated_at INTEGER NOT NULL
       )`,
    );
  }

  private init(): void {
    this.ensureSchema();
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

    if (path === "/regions" && request.method === "GET") {
      return json({ regions: this.listRegions() });
    }

    if (path === "/regions" && request.method === "POST") {
      const body = await readJson(request, 100_000);
      const present = (body as { present?: unknown } | null)?.present;
      if (!Array.isArray(present) || !present.every((id) => typeof id === "string")) {
        return json({ error: "bad_request" }, 400);
      }
      this.pruneRegions(present);
      return json({ ok: true });
    }

    const imageRoute = path.match(/^\/regions\/([^/]+)\/image$/);
    if (imageRoute && request.method === "GET") {
      const region = this.readRegion(decodeURIComponent(imageRoute[1]));
      if (!region) return json({ error: "region_not_found" }, 404);
      return new Response(base64ToBytes(region.image), {
        headers: { "Content-Type": region.mimeType, "Cache-Control": "no-store" },
      });
    }

    const regionRoute = path.match(/^\/regions\/([^/]+)$/);
    if (regionRoute && request.method === "GET") {
      const region = this.readRegion(decodeURIComponent(regionRoute[1]));
      if (!region) return json({ error: "region_not_found" }, 404);
      const { image: _image, ...meta } = region;
      return json(meta);
    }
    if (regionRoute && request.method === "PUT") {
      const snapshot = parseSnapshot(await readJson(request, MAX_SNAPSHOT_CHARS));
      if (!snapshot || snapshot.id !== decodeURIComponent(regionRoute[1])) {
        return json({ error: "bad_request" }, 400);
      }
      if (!this.saveRegion(snapshot)) {
        return json({ error: "too_many_regions" }, 409);
      }
      return json({ ok: true });
    }

    return json({ error: "not_found" }, 404);
  }

  // ---- 영역 ----------------------------------------------------------------

  /** 영역의 이름과 크기. 이미지는 빼고 준다. */
  listRegions(): RegionSummary[] {
    const regions: RegionSummary[] = [];
    for (const row of this.sql.exec("SELECT meta, updated_at FROM regions ORDER BY updated_at")) {
      const meta = JSON.parse(row.meta as string) as RegionMeta;
      regions.push({
        id: meta.id,
        name: meta.name,
        width: meta.width,
        height: meta.height,
        elementCount: meta.elements.length,
        updatedAt: row.updated_at as number,
      });
    }
    return regions;
  }

  /** id로 영역 하나를 이미지까지 읽는다. */
  readRegion(id: string): (RegionSnapshot & { updatedAt: number }) | null {
    const row = this.sql
      .exec("SELECT meta, mime, image, updated_at FROM regions WHERE id = ?", id)
      .toArray()[0];
    if (!row) return null;
    return {
      ...(JSON.parse(row.meta as string) as RegionMeta),
      mimeType: row.mime as string,
      image: row.image as string,
      updatedAt: row.updated_at as number,
    };
  }

  private saveRegion(snapshot: RegionSnapshot): boolean {
    const known = this.sql.exec("SELECT 1 FROM regions WHERE id = ?", snapshot.id).toArray().length > 0;
    if (!known) {
      const count = this.sql.exec("SELECT COUNT(*) AS n FROM regions").one().n as number;
      if (count >= MAX_REGIONS) return false;
    }
    const { image, mimeType, ...meta } = snapshot;
    this.sql.exec(
      "INSERT OR REPLACE INTO regions (id, name, meta, mime, image, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
      snapshot.id,
      snapshot.name,
      JSON.stringify(meta),
      mimeType,
      image,
      Date.now(),
    );
    return true;
  }

  private pruneRegions(present: string[]): void {
    const keep = new Set(present);
    const stored = this.sql.exec("SELECT id FROM regions").toArray();
    for (const row of stored) {
      if (!keep.has(row.id as string)) {
        this.sql.exec("DELETE FROM regions WHERE id = ?", row.id as string);
      }
    }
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

/** 본문이 한도보다 크거나 JSON이 아니면 null을 돌려준다. */
async function readJson(request: Request, maxChars: number): Promise<unknown> {
  const declared = Number(request.headers.get("Content-Length") ?? "0");
  if (declared > maxChars * 4) return null;
  const text = await request.text();
  if (text.length > maxChars) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/** 화면이 보낸 영역을 검사하고, 아는 항목만 골라 담는다. */
function parseSnapshot(value: unknown): RegionSnapshot | null {
  if (typeof value !== "object" || value === null) return null;
  const input = value as Record<string, unknown>;
  const numbers = ["x", "y", "width", "height", "imageWidth", "imageHeight"] as const;
  if (
    typeof input.id !== "string" ||
    input.id.length === 0 ||
    input.id.length > 100 ||
    typeof input.name !== "string" ||
    input.name.length === 0 ||
    input.name.length > 200 ||
    typeof input.image !== "string" ||
    input.image.length === 0 ||
    input.image.length > MAX_IMAGE_CHARS ||
    (input.mimeType !== "image/png" && input.mimeType !== "image/jpeg") ||
    !numbers.every((key) => isFiniteNumber(input[key])) ||
    !Array.isArray(input.elements) ||
    input.elements.length > MAX_REGION_ELEMENTS
  ) {
    return null;
  }
  const elements: RegionElement[] = [];
  for (const candidate of input.elements) {
    if (typeof candidate !== "object" || candidate === null) return null;
    const element = candidate as Record<string, unknown>;
    if (
      typeof element.id !== "string" ||
      typeof element.type !== "string" ||
      !isFiniteNumber(element.x) ||
      !isFiniteNumber(element.y) ||
      !isFiniteNumber(element.width) ||
      !isFiniteNumber(element.height)
    ) {
      return null;
    }
    const clean: RegionElement = {
      id: element.id.slice(0, 100),
      type: element.type.slice(0, 40),
      x: element.x,
      y: element.y,
      width: element.width,
      height: element.height,
    };
    if (typeof element.text === "string") clean.text = element.text.slice(0, 2_000);
    if (typeof element.color === "string") clean.color = element.color.slice(0, 40);
    elements.push(clean);
  }
  return {
    id: input.id,
    name: input.name,
    x: input.x as number,
    y: input.y as number,
    width: input.width as number,
    height: input.height as number,
    imageWidth: input.imageWidth as number,
    imageHeight: input.imageHeight as number,
    mimeType: input.mimeType,
    image: input.image,
    elements,
  };
}

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}
