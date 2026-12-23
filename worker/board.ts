import { DurableObject } from "cloudflare:workers";
import type { Env } from "./env";
import { json } from "./http";
import { isQuotaError, simulateQuota } from "./quota";
import { statsStub } from "./env";
import type { StatsEvent } from "./stats";

/** 보드에 저장하는 요소 하나. Excalidraw 요소를 그대로 담고, 병합에 쓰는 값만 꺼내 본다. */
interface StoredElement {
  id: string;
  version: number;
  versionNonce: number;
  [key: string]: unknown;
}

type ClientMessage =
  | { type: "elements"; elements: unknown[] }
  | { type: "snapshot-done"; id: string }
  | ({ type: "draw-done"; id: number } & DrawReply);

/** 화면이 그리고 나서 돌려주는 답. */
interface DrawReply {
  created?: unknown;
  changed?: unknown;
  deleted?: unknown;
  outside?: unknown;
  error?: unknown;
}

type ServerMessage =
  | { type: "elements"; elements: StoredElement[] }
  | { type: "ready" }
  /** 받은 요소 중 저장하지 못한 것. full은 보드가 가득 찬 것, rate는 너무 자주 보낸 것이다. */
  | { type: "rejected"; ids: string[]; reason: "full" | "rate" | "quota" }
  /** 보드가 서버에서 지워질 시각. 연결할 때와, 사용해서 늦춰질 때 보낸다. */
  | { type: "expiry"; expiresAt: number }
  /** 지금 화면의 영역을 바로 올려 달라는 요청. 끝나면 snapshot-done이 온다. */
  | { type: "snapshot-request"; id: string }
  /** 에이전트가 보낸 도형을 화면에 그려 달라는 요청. 끝나면 draw-done이 온다. */
  | ({ type: "draw"; id: number } & DrawRequestBody);

/** 화면에 넘기는 그리기 요청. pending_draws에도 이 모양 그대로 적어 둔다. */
type DrawRequestBody = AgentAction & {
  regionId: string;
  /** 보드 전체에 그릴 때만 있다. 좌표 (0, 0)이 캔버스의 어디인지. */
  origin: { x: number; y: number } | null;
};

/** 에이전트가 보드에 시키는 일. 내용은 worker/shapes.ts가 검사해서 넘긴다. */
export type AgentAction =
  | { kind: "shapes"; shapes: unknown[] }
  | { kind: "diagram"; mermaid: string; x?: number; y?: number }
  | { kind: "edit"; edits: unknown[] };

const WHOLE_BOARD_ID = "all";

/** 에이전트가 영역을 읽은 결과. */
export interface RegionRead extends RegionSnapshot {
  updatedAt: number;
  /** 지금 열려 있는 화면에서 방금 받아 온 내용이면 true. */
  live: boolean;
  /** 이미지의 왼쪽 위가 좌표로 어디인지. 이름 붙은 영역은 늘 (0, 0)이고, 보드 전체만 달라질 수 있다. */
  offsetX: number;
  offsetY: number;
  /** 이 이미지를 그린 뒤에 보드의 요소가 바뀌었다. 화면이 닫혀 있을 때만 본다. */
  newerChanges: boolean;
}

export type DrawResult =
  | { status: "region_not_found"; regions: RegionSummary[] }
  /** 화면이 그렸다. */
  | {
      status: "drawn";
      region: string;
      created: Array<{ id: string; type: string; name?: string }>;
      changed: number;
      deleted: number;
      /** 영역에 다 들어가지 않아 영역 밖에 놓인 요소의 수. */
      outside: number;
    }
  /** 보드가 열려 있지 않거나 응답이 없어서 맡아 두었다. 다음에 열릴 때 그려진다. */
  | { status: "queued"; region: string; reason: "board_not_open" | "no_reply" }
  | { status: "failed"; region: string; error: string };

// 열려 있는 화면에 영역을 새로 올려 달라고 한 뒤 기다리는 시간.
const SNAPSHOT_WAIT_MS = 4_000;
// 화면이 도형을 그렸다고 답할 때까지 기다리는 시간.
const DRAW_WAIT_MS = 6_000;
// 다이어그램은 화면이 변환기를 처음 불러올 때 시간이 더 걸린다.
const DIAGRAM_WAIT_MS = 15_000;
const MAX_PENDING_DRAWS = 100;
// 화면은 15초마다 ping을 보내지만, 브라우저는 가려진 탭의 타이머를 1분에 한 번까지 늦춘다.
// 그래서 넉넉히 기다린 뒤에야 죽은 소켓으로 보고 닫는다. 그 전에 잠든 화면은
// 요청에 답이 없는 것으로 걸러진다 (SNAPSHOT_WAIT_MS, DRAW_WAIT_MS).
const VIEWER_SILENCE_MS = 150_000;

// 웹소켓 메시지 하나의 크기를 이 정도로 끊는다 (플랫폼 한도보다 충분히 작게).
const MESSAGE_CHUNK_CHARS = 200_000;
// 요소 하나의 JSON 길이 한도. 긴 필기 한 획도 이 안에 들어온다.
const MAX_ELEMENT_CHARS = 1_000_000;

// 저장 방식. 무료 플랜은 하루에 쓸 수 있는 행 수가 계정 전체에 정해져 있다(10만 행).
// 요소를 하나씩 한 행에 쓰면 요소마다 행이 쓰이므로(색인까지 2행), 요소를 덩어리 몇 개에 나눠 담고
// 화면이 보낸 묶음 하나마다 바뀐 덩어리만 다시 쓴다. 덩어리 하나는 행 하나다.
// 새 요소는 마지막 덩어리에 들어가므로 보통은 한 묶음에 한 행이다. 덩어리가 크면 그만큼 매번 길게 다시 쓴다.
// 저장을 미뤄 모으지는 않는다. 타이머가 걸려 있는 동안은 객체가 잠들지 못해 실행 시간(무료 하루 13,000 GB-s)이 계속 든다.
const CHUNK_CHARS = 500_000;

// 보드 만료. 마지막으로 쓴 뒤 이만큼 지나면 보드를 서버에서 지운다 (F11, D5).
const BOARD_TTL_MS = 24 * 60 * 60 * 1000;
// 만료 시각을 쓸 때마다 저장소에 한 행, 알람에 한 행이 쓰인다. 그래서 쓸 때마다 늦추지 않고,
// 남은 시간이 만료 시간보다 짧아졌을 때만 이만큼 더 넉넉하게 늦춘다. 보드는 마지막 사용 뒤
// 24시간에서 25시간 사이에 지워진다. 계속 쓰는 동안 한 시간에 두 행이다.
const EXPIRY_SLACK_RATIO = 1 / 24;

// 에이전트가 이 보드에서 한 일 (F18). 보드가 지워질 때 한 번, 숫자로만 보고한다.
/** 도구 호출이 한 번 이상 있었다 */
const AGENT_CONNECTED = 1;
/** read_region으로 영역을 읽었다 */
const AGENT_READ = 2;
/** 그린 것이 화면에 나타났다 */
const AGENT_DREW = 4;
// 만료로 닫을 때 화면에 보내는 닫힘 코드. 화면은 이것을 보고 다시 연결하지 않는다.
const CLOSE_EXPIRED = 4404;

// 크기 한도 (F16). 글자 수로 센다. 내용이 거의 ASCII(JSON, base64)라서 바이트 수와 같다.
// 보드 전체: 요소, 영역 이미지, 이미지 파일을 모두 더한 것.
const MAX_BOARD_CHARS = 25_000_000;
// 요소 전체. 펜 필기와 도형이다.
const MAX_ELEMENTS_CHARS = 10_000_000;
// 영역 하나를 올리는 요청의 본문 한도. 이미지(base64)와 요소 목록이 들어간다.
const MAX_SNAPSHOT_CHARS = 1_900_000;
const MAX_IMAGE_CHARS = 1_700_000;
const MAX_REGION_ELEMENTS = 5_000;
// 이름 붙은 영역의 수. 보드 전체(#all)는 세지 않는다. src/regions.ts의 MAX_REGIONS와 같아야 한다.
const MAX_REGIONS = 30;
// 보드에 놓인 이미지 파일 하나의 한도(data URL의 글자 수)와 개수.
const MAX_FILE_CHARS = 1_900_000;
const MAX_FILES = 100;

// 요청 횟수 한도 (F16). 보드 하나가 계정 전체의 무료 한도를 혼자 다 쓰지 못하게 한다.
// 메모리에만 두어 행을 쓰지 않는다. 객체가 잠들면 처음으로 돌아가지만, 계속 보내는 동안에는 잠들지 않는다.
// 사람이 쓰는 빠르기의 몇 배로 잡았다. 펜으로 빠르게 쓸 때 화면이 보내는 묶음은 1초에 2~3개다.
const ELEMENT_MESSAGES = { burst: 300, perSecond: 3 };
// 영역 이미지와 이미지 파일 올리기.
const UPLOADS = { burst: 60, perSecond: 1 };
// 에이전트의 도구 호출 (영역 목록·읽기, 그리기). 그린 뒤 결과를 돌려줄 때도 하나로 센다.
const AGENT_CALLS = { burst: 60, perSecond: 1 };

/** 처음에 burst만큼 쓸 수 있고, 1초에 perSecond만큼 다시 찬다. */
class Bucket {
  private tokens: number;
  private last = Date.now();
  constructor(private readonly limit: { burst: number; perSecond: number }) {
    this.tokens = limit.burst;
  }
  take(): boolean {
    const now = Date.now();
    this.tokens = Math.min(this.limit.burst, this.tokens + ((now - this.last) / 1000) * this.limit.perSecond);
    this.last = now;
    if (this.tokens < 1) return false;
    this.tokens -= 1;
    return true;
  }
}

/** 에이전트의 도구 호출이 너무 잦아 거절했다. */
export interface RateLimited {
  rateLimited: true;
}
const RATE_LIMITED: RateLimited = { rateLimited: true };
const IMAGE_MIME_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "image/svg+xml",
  "image/bmp",
  "image/avif",
]);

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
  fill?: string;
  strokeStyle?: string;
  fontSize?: number;
  from?: string;
  to?: string;
  agent?: boolean;
}

/** 화면이 올려 둔 영역 하나. 이미지를 뺀 부분이다. */
export interface RegionMeta {
  /** 화면의 시계로 이 영역을 그린 시각. 이 항목이 생기기 전에 올라온 영역에는 없다. */
  takenAt?: number;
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

/** 메모리에 든 요소 하나. 저장할 때 다시 직렬화하지 않도록 JSON을 그대로 들고 있다. */
interface HeldElement {
  json: string;
  version: number;
  nonce: number;
  /** 화면의 시계로 마지막으로 바뀐 시각 (Excalidraw의 updated). */
  updated: number;
  /** 캔버스에서 차지하는 상자. 회전은 무시한 대강의 범위다. */
  box: Box;
  /** 담긴 덩어리의 번호 (element_chunks.idx). */
  chunk: number;
}

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface HeldChunk {
  ids: Set<string>;
  chars: number;
}

/**
 * 보드 하나 = Durable Object 하나.
 * 요소를 덩어리 단위로 SQLite에 저장하고, 열려 있는 화면들과 웹소켓으로 주고받는다.
 * 메모리에도 들고 있어서 읽을 때는 저장소를 다시 읽지 않는다.
 */
export class Board extends DurableObject<Env> {
  private readonly sql: SqlStorage;
  private created: boolean | null = null;
  /** 저장해 둔 만료 시각. 처음 필요할 때 읽는다. */
  private expiresAt: number | null = null;
  /** 에이전트가 한 일의 표시(AGENT_*). 처음 필요할 때 읽는다. */
  private agentFlags: number | null = null;
  /** 저장소에 있는 요소의 사본. 처음 필요할 때 읽는다 (잠들었다 깨면 다시 읽는다). */
  private held: { elements: Map<string, HeldElement>; chunks: Map<number, HeldChunk> } | null = null;
  private readonly dirtyChunks = new Set<number>();
  /** 영역과 이미지 파일의 크기 (id → 글자 수). 보드 전체의 크기를 셀 때 쓴다. 처음 필요할 때 읽는다. */
  private sizes: { regions: Map<string, number>; files: Map<string, number> } | null = null;
  private readonly elementMessages = new Bucket(ELEMENT_MESSAGES);
  private readonly uploads = new Bucket(UPLOADS);
  private readonly agentCalls = new Bucket(AGENT_CALLS);
  /** 화면의 답을 기다리는 요청들. 답이 오면 풀린다. */
  private readonly snapshotWaiters = new Map<string, () => void>();
  private readonly drawWaiters = new Map<number, (reply: DrawReply) => void>();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql = simulateQuota(ctx.storage.sql, env.QUOTA_TEST_FROM);
    // 화면이 주기적으로 보내는 "ping"에 이 객체를 깨우지 않고 "pong"으로 답한다.
    // 마지막으로 답한 시각으로 그 화면이 살아 있는지 안다.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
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
    // 요소를 담은 덩어리. data는 요소 JSON의 배열이다.
    // 정수 키라서 한 덩어리를 고쳐 쓸 때 색인 행이 따로 쓰이지 않는다.
    this.sql.exec(
      `CREATE TABLE IF NOT EXISTS element_chunks (
         idx INTEGER PRIMARY KEY,
         data TEXT NOT NULL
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
    this.sql.exec(
      `CREATE TABLE IF NOT EXISTS files (
         id TEXT PRIMARY KEY,
         mime TEXT NOT NULL,
         data TEXT NOT NULL,
         created INTEGER NOT NULL
       )`,
    );
    this.sql.exec(
      `CREATE TABLE IF NOT EXISTS pending_draws (
         id INTEGER PRIMARY KEY AUTOINCREMENT,
         region_id TEXT NOT NULL,
         shapes TEXT NOT NULL,
         created_at INTEGER NOT NULL
       )`,
    );
  }

  // ---- 다른 Worker 코드가 부르는 메서드 (HTTP로는 닿지 않는다) ------------------

  /** 보드를 만든다. POST /api/boards만 부른다. */
  async create(): Promise<void> {
    this.ensureSchema();
    const createdAt = Date.now();
    this.sql.exec(
      "INSERT OR IGNORE INTO meta (key, value) VALUES ('createdAt', ?)",
      String(createdAt),
    );
    this.created = true;
    this.touch();
    await this.report(createdAt, { type: "created" });
  }

  isCreated(): boolean {
    if (!this.exists()) return false;
    this.touch();
    return true;
  }

  /** 영역 목록. 화면이 열려 있으면 방금 만든 영역까지 들어오도록 먼저 새로 올리게 한다. */
  async regionList(): Promise<RegionSummary[] | RateLimited | null> {
    if (!this.exists()) return null;
    if (!this.agentCalls.take()) return RATE_LIMITED;
    this.touch();
    this.mark(AGENT_CONNECTED);
    await this.requestSnapshot();
    return this.listRegions();
  }

  /**
   * 에이전트가 영역을 읽는다. 화면이 열려 있으면 지금 내용을 새로 받아 오고,
   * 닫혀 있으면 마지막으로 올라온 내용을 준다.
   */
  async regionRead(
    name: string,
    /** 에이전트가 read_region으로 부른 것인가. 그린 뒤에 결과를 보여 주려고 읽는 것은 아니다. */
    asTool = false,
  ): Promise<
    RegionRead | { notFound: true; regions: RegionSummary[] } | { empty: true; live: boolean } | RateLimited | null
  > {
    if (!this.exists()) return null;
    if (!this.agentCalls.take()) return RATE_LIMITED;
    this.touch();
    const live = await this.requestSnapshot();
    const id = this.findRegionId(name);
    const region = id ? this.readRegion(id) : null;
    // 빈 보드를 본 것도 읽은 것이다. 없는 영역을 찾은 것은 아니다.
    if (asTool) this.mark(region || id === WHOLE_BOARD_ID ? AGENT_CONNECTED | AGENT_READ : AGENT_CONNECTED);
    // 보드에 아무것도 없으면 보드 전체의 이미지도 없다. 없는 영역과는 다르게 알려 준다.
    if (!region && id === WHOLE_BOARD_ID) return { empty: true, live };
    if (!region) return { notFound: true, regions: this.listRegions() };
    const newerChanges = !live && this.changedSince(region, id === WHOLE_BOARD_ID);
    if (id !== WHOLE_BOARD_ID) return { ...region, live, offsetX: 0, offsetY: 0, newerChanges };
    // 보드 전체를 감싸는 상자는 내용이 늘면 왼쪽 위로도 커진다. 그때마다 좌표의 기준이 바뀌면
    // 에이전트가 앞서 쓰던 좌표가 틀어지므로, 기준점은 처음 정한 자리에 둔다.
    // 대신 이미지의 왼쪽 위가 그 기준에서 어디인지를 함께 알려 준다.
    const origin = this.wholeBoardOrigin(region);
    const offsetX = Math.round(region.x - origin.x);
    const offsetY = Math.round(region.y - origin.y);
    return {
      ...region,
      elements: region.elements.map((element) => ({ ...element, x: element.x + offsetX, y: element.y + offsetY })),
      live,
      offsetX,
      offsetY,
      newerChanges,
    };
  }

  /**
   * 영역 이미지를 그린 뒤에 그 영역 안의 요소가 바뀌었는가. 화면은 손을 멈춘 뒤에야 영역을 올리므로,
   * 그 전에 화면이 잠들면 마지막 몇 획이 이미지에 없을 수 있다. 두 시각 모두 같은 화면의 시계다.
   * 화면은 바뀌지 않은 영역을 다시 올리지 않으므로, 영역 밖에서 바뀐 것은 세지 않는다.
   */
  private changedSince(region: RegionMeta, wholeBoard: boolean): boolean {
    if (region.takenAt === undefined) return false;
    const after = region.takenAt + 1000;
    for (const element of this.elements().elements.values()) {
      if (element.updated <= after) continue;
      if (wholeBoard) return true;
      const box = element.box;
      const overlaps =
        box.x <= region.x + region.width &&
        box.x + box.width >= region.x &&
        box.y <= region.y + region.height &&
        box.y + box.height >= region.y;
      if (overlaps) return true;
    }
    return false;
  }

  /** 보드 전체(#all)의 좌표 기준점. 처음 읽거나 그릴 때 정하고, 그 뒤로는 바꾸지 않는다. */
  private wholeBoardOrigin(region: { x: number; y: number }): { x: number; y: number } {
    const remembered = this.sql.exec("SELECT value FROM meta WHERE key = 'allOrigin'").toArray()[0];
    if (remembered) return JSON.parse(remembered.value as string) as { x: number; y: number };
    const origin = { x: region.x, y: region.y };
    this.sql.exec("INSERT OR REPLACE INTO meta (key, value) VALUES ('allOrigin', ?)", JSON.stringify(origin));
    return origin;
  }

  /** 에이전트가 영역에 도형을 그린다. */
  async draw(name: string, action: AgentAction): Promise<DrawResult | RateLimited | null> {
    if (!this.exists()) return null;
    if (!this.agentCalls.take()) return RATE_LIMITED;
    this.touch();
    this.mark(AGENT_CONNECTED);
    await this.requestSnapshot();
    const regionId = this.findRegionId(name);
    // 빈 보드에는 보드 전체의 스냅샷이 없다. 그래도 그릴 수는 있어야 한다 (기준점은 캔버스의 (0, 0)).
    const region =
      (regionId ? this.readRegion(regionId) : null) ??
      (regionId === WHOLE_BOARD_ID ? { name: "all", x: 0, y: 0 } : null);
    if (!regionId || !region) return { status: "region_not_found", regions: this.listRegions() };

    const pending = this.sql.exec("SELECT COUNT(*) AS n FROM pending_draws").one().n as number;
    if (pending >= MAX_PENDING_DRAWS) {
      return { status: "failed", region: region.name, error: "too many drawings are waiting for the board to open" };
    }
    // 보드 전체에 그릴 때는 고정해 둔 기준점을 쓴다.
    const origin = regionId === WHOLE_BOARD_ID ? this.wholeBoardOrigin(region) : null;
    // 먼저 적어 두고 보낸다. 화면이 답하면 지운다. 답이 없으면 다음 연결 때 다시 보낸다.
    const request: DrawRequestBody = { ...action, regionId, origin };
    const row = this.sql
      .exec(
        "INSERT INTO pending_draws (region_id, shapes, created_at) VALUES (?, ?, ?) RETURNING id",
        regionId,
        JSON.stringify(request),
        Date.now(),
      )
      .one();
    const id = row.id as number;

    // 열려 있는 화면 모두에 보낸다. 도형의 id가 요청 번호로 정해지므로 겹쳐 그려지지 않는다.
    const viewers = this.liveViewers();
    if (viewers.length === 0) return { status: "queued", region: region.name, reason: "board_not_open" };

    const reply = await new Promise<DrawReply | null>((resolve) => {
      const timer = setTimeout(() => {
        this.drawWaiters.delete(id);
        resolve(null);
      }, action.kind === "diagram" ? DIAGRAM_WAIT_MS : DRAW_WAIT_MS);
      this.drawWaiters.set(id, (value) => {
        clearTimeout(timer);
        resolve(value);
      });
      for (const viewer of viewers) this.send(viewer, { type: "draw", id, ...request });
    });
    if (!reply) return { status: "queued", region: region.name, reason: "no_reply" };
    if (typeof reply.error === "string") return { status: "failed", region: region.name, error: reply.error };
    const created = Array.isArray(reply.created)
      ? reply.created
          .filter(
            (item): item is { id: string; type: string; name?: unknown } =>
              typeof item?.id === "string" && typeof item?.type === "string",
          )
          .map((item) => ({ id: item.id, type: item.type, ...(typeof item.name === "string" ? { name: item.name } : {}) }))
      : [];
    const count = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : 0);
    return {
      status: "drawn",
      region: region.name,
      created,
      changed: count(reply.changed),
      deleted: count(reply.deleted),
      outside: count(reply.outside),
    };
  }

  /**
   * 살아 있을 수 있는 화면의 소켓만 고른다. 기기가 잠들면 소켓은 열린 채로 답이 없으므로,
   * 오랫동안 ping이 없던 소켓은 닫고 뺀다.
   */
  private liveViewers(): WebSocket[] {
    const now = Date.now();
    const live: WebSocket[] = [];
    for (const ws of this.ctx.getWebSockets()) {
      const attachment = ws.deserializeAttachment() as { connectedAt?: number } | null;
      const lastPing = this.ctx.getWebSocketAutoResponseTimestamp(ws)?.getTime() ?? 0;
      const lastSeen = Math.max(lastPing, attachment?.connectedAt ?? 0);
      if (now - lastSeen > VIEWER_SILENCE_MS) {
        try {
          ws.close(1001, "no heartbeat");
        } catch {
          // 이미 닫혔다.
        }
        continue;
      }
      live.push(ws);
    }
    return live;
  }

  /** 열려 있는 화면에 영역을 지금 올려 달라고 한다. 제때 올라왔으면 true. */
  private async requestSnapshot(): Promise<boolean> {
    const viewers = this.liveViewers();
    if (viewers.length === 0) return false;
    const id = crypto.randomUUID();
    return new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => {
        this.snapshotWaiters.delete(id);
        resolve(false);
      }, SNAPSHOT_WAIT_MS);
      this.snapshotWaiters.set(id, () => {
        clearTimeout(timer);
        resolve(true);
      });
      for (const viewer of viewers) this.send(viewer, { type: "snapshot-request", id });
    });
  }

  /** `#설계 초안`, `설계  초안`, `ALL`, `전체` 같은 표기를 받아 영역 id를 찾는다. */
  private findRegionId(name: string): string | null {
    const key = normalizeRegionName(name);
    if (key === "all" || key === "전체") return WHOLE_BOARD_ID;
    for (const row of this.sql.exec("SELECT id, name FROM regions")) {
      if (normalizeRegionName(row.name as string) === key) return row.id as string;
    }
    return null;
  }

  private sendPendingDraws(ws: WebSocket): void {
    for (const row of this.sql.exec("SELECT id, shapes FROM pending_draws ORDER BY id")) {
      const request = JSON.parse(row.shapes as string) as DrawRequestBody;
      // kind가 없는 것은 이 항목이 생기기 전에 맡아 둔 도형이다.
      this.send(ws, { type: "draw", id: row.id as number, ...request, kind: request.kind ?? "shapes" } as ServerMessage);
    }
  }

  // ---- 요청 처리 -----------------------------------------------------------

  async fetch(request: Request): Promise<Response> {
    const path = new URL(request.url).pathname;

    if (!this.exists()) {
      return json({ error: "board_not_found" }, 404);
    }
    // 보드를 열거나 영역·이미지를 올리는 것도 사용이다.
    this.touch();

    if (path === "/" && request.method === "GET") {
      return json({ ok: true, expiresAt: this.currentExpiry() });
    }

    if (path === "/ws") {
      if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
        return json({ error: "websocket_expected" }, 426);
      }
      const pair = new WebSocketPair();
      this.ctx.acceptWebSocket(pair[1]);
      pair[1].serializeAttachment({ connectedAt: Date.now() });
      this.sendAllElements(pair[1]);
      this.send(pair[1], { type: "expiry", expiresAt: this.currentExpiry() });
      // 보드가 닫혀 있는 동안 에이전트가 맡긴 그림을 넘긴다.
      this.sendPendingDraws(pair[1]);
      return new Response(null, { status: 101, webSocket: pair[0] });
    }

    const fileRoute = path.match(/^\/files\/([A-Za-z0-9_-]{1,100})$/);
    if (fileRoute && request.method === "GET") {
      const row = this.sql.exec("SELECT mime, data, created FROM files WHERE id = ?", fileRoute[1]).toArray()[0];
      if (!row) return json({ error: "file_not_found" }, 404);
      return json({ id: fileRoute[1], mimeType: row.mime, dataURL: row.data, created: row.created });
    }
    if (fileRoute && request.method === "PUT") {
      if (!this.uploads.take()) return json({ error: "rate_limited" }, 429);
      const body = (await readJson(request, MAX_FILE_CHARS + 1_000)) as Record<string, unknown> | null;
      const mimeType = body?.mimeType;
      const dataURL = body?.dataURL;
      if (
        typeof mimeType !== "string" ||
        !IMAGE_MIME_TYPES.has(mimeType) ||
        typeof dataURL !== "string" ||
        dataURL.length > MAX_FILE_CHARS ||
        !dataURL.startsWith(`data:${mimeType}`)
      ) {
        return json({ error: "bad_request" }, 400);
      }
      const files = this.sizeTable().files;
      const previous = files.get(fileRoute[1]);
      if (previous === undefined && files.size >= MAX_FILES) return json({ error: "too_many_files" }, 409);
      if (this.boardChars() - (previous ?? 0) + dataURL.length > MAX_BOARD_CHARS) {
        return json({ error: "board_full" }, 413);
      }
      const created = isFiniteNumber(body?.created) ? Math.round(body.created as number) : Date.now();
      this.sql.exec(
        "INSERT OR REPLACE INTO files (id, mime, data, created) VALUES (?, ?, ?, ?)",
        fileRoute[1],
        mimeType,
        dataURL,
        created,
      );
      files.set(fileRoute[1], dataURL.length);
      return json({ ok: true });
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
      if (!this.uploads.take()) return json({ error: "rate_limited" }, 429);
      const snapshot = parseSnapshot(await readJson(request, MAX_SNAPSHOT_CHARS));
      if (!snapshot || snapshot.id !== decodeURIComponent(regionRoute[1])) {
        return json({ error: "bad_request" }, 400);
      }
      const refused = this.saveRegion(snapshot);
      if (refused === "too_many_regions") return json({ error: refused }, 409);
      if (refused === "board_full") return json({ error: refused }, 413);
      return json({ ok: true });
    }

    return json({ error: "not_found" }, 404);
  }

  // ---- 만료 ----------------------------------------------------------------

  private ttl(): number {
    const override = Number(this.env.BOARD_TTL_MS);
    return Number.isFinite(override) && override > 0 ? override : BOARD_TTL_MS;
  }

  private currentExpiry(): number {
    if (this.expiresAt === null) {
      const row = this.sql.exec("SELECT value FROM meta WHERE key = 'expiresAt'").toArray()[0];
      this.expiresAt = row ? Number(row.value) : 0;
    }
    return this.expiresAt;
  }

  /**
   * 보드를 썼다. 만료 시각이 마지막 사용 뒤 TTL보다 이르면 늦추고 알람을 다시 건다.
   * 늦춘 시각은 열려 있는 화면에 알린다.
   */
  private touch(): void {
    const ttl = this.ttl();
    const now = Date.now();
    if (this.currentExpiry() >= now + ttl) return;
    const expiresAt = now + ttl + Math.round(ttl * EXPIRY_SLACK_RATIO);
    try {
      this.sql.exec(
        "INSERT INTO meta (key, value) VALUES ('expiresAt', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        String(expiresAt),
      );
    } catch (error) {
      // 무료 한도를 다 써서 쓰지 못했다. 만료 시각을 늦추지 못할 뿐, 보드를 열고 읽는 것은 막지 않는다.
      if (isQuotaError(error)) return;
      throw error;
    }
    this.expiresAt = expiresAt;
    this.ctx.storage.setAlarm(expiresAt).catch((error) => console.error("Moonpil: 알람을 걸지 못함", error));
    for (const ws of this.ctx.getWebSockets()) this.send(ws, { type: "expiry", expiresAt });
  }

  // ---- 쓰임 세기 (F18) -----------------------------------------------------

  private agent(): number {
    if (this.agentFlags === null) {
      const row = this.sql.exec("SELECT value FROM meta WHERE key = 'agent'").toArray()[0];
      this.agentFlags = row ? Number(row.value) : 0;
    }
    return this.agentFlags;
  }

  /**
   * 에이전트가 한 일을 적어 둔다. 이미 적힌 것은 다시 쓰지 않으므로 보드 하나에 많아야 세 번 쓴다.
   * 세는 일이 도구 호출을 실패시키면 안 되므로, 쓰지 못해도(무료 한도 등) 그냥 넘어간다.
   */
  private mark(flags: number): void {
    try {
      const before = this.agent();
      if ((before & flags) === flags) return;
      this.sql.exec(
        "INSERT INTO meta (key, value) VALUES ('agent', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        String(before | flags),
      );
      this.agentFlags = before | flags;
    } catch (error) {
      if (!isQuotaError(error)) console.error("Moonpil: 에이전트 표시를 적지 못함", error);
    }
  }

  /** 숫자를 세는 객체에 알린다. 알리지 못해도 보드를 만들고 지우는 일은 그대로 한다. */
  private async report(createdAt: number, event: StatsEvent): Promise<void> {
    try {
      await statsStub(this.env).record(createdAt, event);
    } catch (error) {
      if (!isQuotaError(error)) console.error("Moonpil: 쓰임을 세지 못함", error);
    }
  }

  /** 지워지기 직전에, 이 보드가 어떻게 쓰였는지를 만들어진 날의 숫자에 더한다. */
  private async reportOutcome(): Promise<void> {
    let createdAt = Date.now();
    let flags = 0;
    try {
      const row = this.sql.exec("SELECT value FROM meta WHERE key = 'createdAt'").toArray()[0];
      if (row) createdAt = Number(row.value);
      flags = this.agent();
    } catch (error) {
      console.error("Moonpil: 보드의 기록을 읽지 못함", error);
    }
    await this.report(createdAt, {
      type: "expired",
      connected: (flags & AGENT_CONNECTED) !== 0,
      roundTrip: (flags & AGENT_READ) !== 0 && (flags & AGENT_DREW) !== 0,
    });
  }

  /** 만료 시각이 되면 보드를 지운다. 그 사이에 썼으면 다시 건다. */
  async alarm(): Promise<void> {
    if (!this.exists()) return;
    const expiresAt = this.currentExpiry();
    if (expiresAt > Date.now()) {
      await this.ctx.storage.setAlarm(expiresAt);
      return;
    }
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.close(CLOSE_EXPIRED, "board expired");
      } catch {
        // 이미 닫혔다.
      }
    }
    await this.reportOutcome();
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
    // 메모리에 든 것도 버린다. 같은 코드로 다시 들어오면 없는 보드로 본다.
    this.created = null;
    this.expiresAt = null;
    this.agentFlags = null;
    this.held = null;
    this.sizes = null;
    this.dirtyChunks.clear();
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

  /** 영역을 저장한다. 한도에 걸리면 그 이유를 돌려준다. */
  private saveRegion(snapshot: RegionSnapshot): "too_many_regions" | "board_full" | null {
    const regions = this.sizeTable().regions;
    const previous = regions.get(snapshot.id);
    if (previous === undefined && snapshot.id !== WHOLE_BOARD_ID) {
      let named = 0;
      for (const id of regions.keys()) if (id !== WHOLE_BOARD_ID) named += 1;
      if (named >= MAX_REGIONS) return "too_many_regions";
    }
    const { image, mimeType, ...meta } = snapshot;
    const metaJson = JSON.stringify(meta);
    const size = metaJson.length + image.length;
    if (this.boardChars() - (previous ?? 0) + size > MAX_BOARD_CHARS) return "board_full";
    // 있는 행은 고쳐 쓴다. INSERT OR REPLACE는 지우고 새로 넣어서 색인까지 2행으로 세어진다.
    this.sql.exec(
      `INSERT INTO regions (id, name, meta, mime, image, updated_at) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET name = excluded.name, meta = excluded.meta, mime = excluded.mime,
         image = excluded.image, updated_at = excluded.updated_at`,
      snapshot.id,
      snapshot.name,
      metaJson,
      mimeType,
      image,
      Date.now(),
    );
    regions.set(snapshot.id, size);
    return null;
  }

  private pruneRegions(present: string[]): void {
    const keep = new Set(present);
    const stored = this.sql.exec("SELECT id FROM regions").toArray();
    for (const row of stored) {
      if (!keep.has(row.id as string)) {
        this.sql.exec("DELETE FROM regions WHERE id = ?", row.id as string);
        this.sizes?.regions.delete(row.id as string);
      }
    }
  }

  // ---- 크기 ----------------------------------------------------------------

  private sizeTable(): { regions: Map<string, number>; files: Map<string, number> } {
    if (this.sizes) return this.sizes;
    const sizes = { regions: new Map<string, number>(), files: new Map<string, number>() };
    for (const row of this.sql.exec("SELECT id, LENGTH(meta) + LENGTH(image) AS n FROM regions")) {
      sizes.regions.set(row.id as string, row.n as number);
    }
    for (const row of this.sql.exec("SELECT id, LENGTH(data) AS n FROM files")) {
      sizes.files.set(row.id as string, row.n as number);
    }
    this.sizes = sizes;
    return sizes;
  }

  private elementsChars(): number {
    let total = 0;
    for (const chunk of this.elements().chunks.values()) total += chunk.chars;
    return total;
  }

  /** 보드 전체의 크기: 요소, 영역, 이미지 파일. */
  private boardChars(): number {
    const { regions, files } = this.sizeTable();
    let total = this.elementsChars();
    for (const size of regions.values()) total += size;
    for (const size of files.values()) total += size;
    return total;
  }

  // ---- 저장 ----------------------------------------------------------------

  /** 처음 부르면 저장소에서 요소를 읽어 메모리에 올린다. */
  private elements(): { elements: Map<string, HeldElement>; chunks: Map<number, HeldChunk> } {
    if (this.held) return this.held;
    const held = { elements: new Map<string, HeldElement>(), chunks: new Map<number, HeldChunk>() };
    this.held = held;
    for (const row of this.sql.exec("SELECT idx, data FROM element_chunks")) {
      const idx = row.idx as number;
      const chunk: HeldChunk = { ids: new Set(), chars: 0 };
      held.chunks.set(idx, chunk);
      for (const element of JSON.parse(row.data as string) as StoredElement[]) {
        const json = JSON.stringify(element);
        held.elements.set(element.id, {
          json,
          version: element.version,
          nonce: element.versionNonce,
          updated: updatedOf(element),
          box: boxOf(element),
          chunk: idx,
        });
        chunk.ids.add(element.id);
        chunk.chars += json.length + 1;
      }
    }
    this.migrateElementRows();
    return held;
  }

  /** 요소를 한 행에 하나씩 쓰던 때의 보드를 덩어리로 옮긴다. */
  private migrateElementRows(): void {
    const old = this.sql
      .exec("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'elements'")
      .toArray();
    if (old.length === 0) return;
    const rows = this.sql.exec("SELECT json FROM elements").toArray();
    // 이미 저장되어 있던 것이므로 크기 한도로 거르지 않는다.
    this.acceptElements(rows.map((row) => JSON.parse(row.json as string) as unknown), false);
    this.sql.exec("DROP TABLE elements");
  }

  /** 요소를 덩어리에 넣는다. 마지막 덩어리에 자리가 없으면 새 덩어리를 연다. */
  private place(id: string, element: HeldElement): void {
    const chunks = this.held!.chunks;
    let last = -1;
    for (const idx of chunks.keys()) last = Math.max(last, idx);
    const lastChunk = chunks.get(last);
    let idx = last;
    if (!lastChunk || (lastChunk.ids.size > 0 && lastChunk.chars + element.json.length + 1 > CHUNK_CHARS)) {
      idx = last + 1;
      chunks.set(idx, { ids: new Set(), chars: 0 });
    }
    const chunk = chunks.get(idx)!;
    chunk.ids.add(id);
    chunk.chars += element.json.length + 1;
    element.chunk = idx;
    this.dirtyChunks.add(idx);
  }

  /**
   * 바뀐 덩어리를 지금 저장한다. 중간에 await가 없으므로 한꺼번에 쓰인다.
   * 쓰다가 실패하면(저장 공간이 찼을 때 등) 메모리의 사본을 버려서, 다음에 저장소의 내용을 다시 읽게 한다.
   */
  private writeDirtyChunks(): void {
    if (!this.held) return;
    const { elements, chunks } = this.held;
    try {
      for (const idx of this.dirtyChunks) {
        const chunk = chunks.get(idx);
        if (!chunk || chunk.ids.size === 0) {
          chunks.delete(idx);
          this.sql.exec("DELETE FROM element_chunks WHERE idx = ?", idx);
          continue;
        }
        const jsons: string[] = [];
        for (const id of chunk.ids) jsons.push(elements.get(id)!.json);
        this.sql.exec(
          "INSERT INTO element_chunks (idx, data) VALUES (?, ?) ON CONFLICT(idx) DO UPDATE SET data = excluded.data",
          idx,
          `[${jsons.join(",")}]`,
        );
      }
    } catch (error) {
      this.held = null;
      throw error;
    } finally {
      this.dirtyChunks.clear();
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
    // 만료로 지워진 뒤에 늦게 도착한 메시지다.
    if (!this.exists()) {
      try {
        ws.close(CLOSE_EXPIRED, "board expired");
      } catch {
        // 이미 닫혔다.
      }
      return;
    }
    if (message?.type === "elements" && Array.isArray(message.elements)) {
      if (!this.elementMessages.take()) {
        // 너무 자주 보낸다. 저장하지 않고, 화면이 나중에 다시 보내게 알린다.
        this.send(ws, { type: "rejected", ids: elementIds(message.elements), reason: "rate" });
        return;
      }
      let result: { accepted: StoredElement[]; rejected: string[] };
      try {
        result = this.acceptElements(message.elements);
      } catch (error) {
        if (!isQuotaError(error)) throw error;
        // 무료 한도를 다 써서 저장하지 못했다. 저장하지 않은 것은 퍼뜨리지 않고, 화면이 나중에 다시 보내게 한다.
        this.send(ws, { type: "rejected", ids: elementIds(message.elements), reason: "quota" });
        return;
      }
      const { accepted, rejected } = result;
      if (accepted.length > 0) {
        this.touch();
        this.broadcastElements(accepted, ws);
      }
      if (rejected.length > 0) this.send(ws, { type: "rejected", ids: rejected, reason: "full" });
    } else if (message?.type === "snapshot-done" && typeof message.id === "string") {
      this.snapshotWaiters.get(message.id)?.();
      this.snapshotWaiters.delete(message.id);
    } else if (message?.type === "draw-done" && Number.isSafeInteger(message.id)) {
      // 늦게 온 답이어도 지운다. 화면이 이미 그렸으므로 다시 보낼 필요가 없다.
      this.sql.exec("DELETE FROM pending_draws WHERE id = ?", message.id);
      // 맡아 두었다가 나중에 그린 것도 여기로 온다. 화면에 나타난 것만 "그렸다"로 센다.
      if (typeof message.error !== "string") this.mark(AGENT_DREW);
      this.drawWaiters.get(message.id)?.({
        created: message.created,
        changed: message.changed,
        deleted: message.deleted,
        outside: message.outside,
        error: message.error,
      });
      this.drawWaiters.delete(message.id);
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
    for (const element of this.elements().elements.values()) jsons.push(element.json);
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
  private acceptElements(
    incoming: unknown[],
    enforceLimits = true,
  ): { accepted: StoredElement[]; rejected: string[] } {
    const { elements, chunks } = this.elements();
    const accepted: StoredElement[] = [];
    const rejected: string[] = [];
    // 한도는 늘어나는 것만 막는다. 지운 요소는 작게 줄여 저장하므로(slimDeleted), 지우면 자리가 난다.
    let elementsTotal = enforceLimits ? this.elementsChars() : 0;
    let boardTotal = enforceLimits ? this.boardChars() : 0;
    for (const incomingElement of incoming) {
      if (!isStoredElement(incomingElement)) continue;
      const candidate = incomingElement.isDeleted === true ? slimDeleted(incomingElement) : incomingElement;
      const elementJson = JSON.stringify(candidate);
      if (elementJson.length > MAX_ELEMENT_CHARS) continue;

      const current = elements.get(candidate.id);
      const newer =
        !current ||
        candidate.version > current.version ||
        (candidate.version === current.version && candidate.versionNonce < current.nonce);
      if (!newer) continue;

      const growth = elementJson.length - (current ? current.json.length : -1);
      if (enforceLimits && growth > 0) {
        if (elementsTotal + growth > MAX_ELEMENTS_CHARS || boardTotal + growth > MAX_BOARD_CHARS) {
          rejected.push(candidate.id);
          continue;
        }
      }
      elementsTotal += growth;
      boardTotal += growth;

      if (current) {
        const chunk = chunks.get(current.chunk)!;
        chunk.chars += elementJson.length - current.json.length;
        current.json = elementJson;
        current.version = candidate.version;
        current.nonce = candidate.versionNonce;
        current.updated = updatedOf(candidate);
        current.box = boxOf(candidate);
        this.dirtyChunks.add(current.chunk);
        // 획이 길어져 덩어리가 넘치면 이 요소를 다른 덩어리로 옮긴다.
        if (chunk.chars > CHUNK_CHARS && chunk.ids.size > 1) {
          chunk.ids.delete(candidate.id);
          chunk.chars -= elementJson.length + 1;
          this.place(candidate.id, current);
        }
      } else {
        const element: HeldElement = {
          json: elementJson,
          version: candidate.version,
          nonce: candidate.versionNonce,
          updated: updatedOf(candidate),
          box: boxOf(candidate),
          chunk: -1,
        };
        elements.set(candidate.id, element);
        this.place(candidate.id, element);
      }
      accepted.push(candidate);
    }
    if (accepted.length > 0) this.writeDirtyChunks();
    return { accepted, rejected };
  }
}

// 지운 요소에 남기는 항목. Excalidraw는 지운 요소를 내용 그대로 남겨 두는데(지운 획의 점까지),
// 서버는 "지워졌다"는 것과 병합에 필요한 값만 있으면 된다. 줄이지 않으면 지워도 보드 크기가 줄지 않고,
// 지운 표시만 붙인 요소로 크기 한도를 피해 갈 수도 있다.
const KEPT_WHEN_DELETED = [
  "id",
  "type",
  "version",
  "versionNonce",
  "isDeleted",
  "updated",
  "index",
  "x",
  "y",
  "width",
  "height",
  "angle",
  "seed",
  "frameId",
  "containerId",
  "fileId",
  "groupIds",
] as const;

/** 지운 요소를 병합과 화면 복원에 필요한 만큼만 남긴다. 화면은 지운 요소를 그리지 않는다. */
function slimDeleted(element: StoredElement): StoredElement {
  const slim: Record<string, unknown> = {};
  for (const key of KEPT_WHEN_DELETED) if (key in element) slim[key] = element[key];
  // 선과 펜 획은 점이 있어야 화면이 읽을 수 있다. 점 하나만 남긴다.
  if (Array.isArray(element.points)) slim.points = [[0, 0]];
  if (Array.isArray(element.pressures)) slim.pressures = [];
  if (typeof element.text === "string") {
    slim.text = "";
    slim.originalText = "";
  }
  // 묶음 id가 지나치게 길면 버린다 (보통은 몇 개다).
  if (JSON.stringify(slim.groupIds ?? []).length > 1_000) slim.groupIds = [];
  return slim as StoredElement;
}

/** 거절한 묶음의 요소 id. 화면이 다시 보낼 것을 고르는 데 쓴다. */
function elementIds(values: unknown[]): string[] {
  const ids: string[] = [];
  for (const value of values) {
    const id = (value as { id?: unknown } | null)?.id;
    if (typeof id === "string" && id.length <= 100) ids.push(id);
  }
  return ids;
}

function boxOf(element: StoredElement): Box {
  const number = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : 0);
  const x = number(element.x);
  const y = number(element.y);
  const width = number(element.width);
  const height = number(element.height);
  // 선과 화살표는 너비나 높이가 음수일 수 있다.
  let left = Math.min(x, x + width);
  let top = Math.min(y, y + height);
  let right = Math.max(x, x + width);
  let bottom = Math.max(y, y + height);
  // 펜 획, 선, 화살표의 x, y는 첫 점이고 나머지 점은 그 왼쪽이나 위로 갈 수 있다. 점이 있으면 점까지 넣는다.
  if (Array.isArray(element.points)) {
    for (const point of element.points as unknown[]) {
      if (!Array.isArray(point)) continue;
      const px = x + number(point[0]);
      const py = y + number(point[1]);
      left = Math.min(left, px);
      top = Math.min(top, py);
      right = Math.max(right, px);
      bottom = Math.max(bottom, py);
    }
  }
  return { x: left, y: top, width: right - left, height: bottom - top };
}

function updatedOf(element: StoredElement): number {
  return typeof element.updated === "number" && Number.isFinite(element.updated) ? element.updated : 0;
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
    if (typeof element.fill === "string") clean.fill = element.fill.slice(0, 40);
    if (typeof element.strokeStyle === "string") clean.strokeStyle = element.strokeStyle.slice(0, 20);
    if (isFiniteNumber(element.fontSize)) clean.fontSize = element.fontSize;
    if (typeof element.from === "string") clean.from = element.from.slice(0, 100);
    if (typeof element.to === "string") clean.to = element.to.slice(0, 100);
    if (element.agent === true) clean.agent = true;
    elements.push(clean);
  }
  return {
    ...(isFiniteNumber(input.takenAt) ? { takenAt: input.takenAt } : {}),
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

/** `#설계 초안`, ` 설계  초안 `을 같은 이름으로 본다. src/regions.ts의 것과 같아야 한다. */
function normalizeRegionName(name: string): string {
  return name.replace(/^#+/, "").trim().replace(/\s+/g, " ").toLowerCase();
}
