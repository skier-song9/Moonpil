import type { DrawResult, RegionElement, RegionRead, RegionSummary } from "./board";
import { BOARD_CODE_PATTERN, PAIR_CODE_PATTERN, cleanCode } from "./codes";
import { boardStub, pairStub, type Env } from "./env";

// MCP 서버. JSON-RPC를 Streamable HTTP로 받고, 요청 사이에 기억하는 상태가 없다.
// 에이전트는 connect_board로 받은 보드 id를 도구를 부를 때마다 함께 보낸다.
// 요청을 다루는 방식은 checks/mcp-image-check.mjs에서 Claude Code로 확인한 것과 같다.

const SERVER_INSTRUCTIONS = `Pilgi is a drawing board the user keeps open in a browser, often on an iPad with a pen. The user sketches and writes by hand there, and you can look at it and draw on it.

- When the user gives you a board code ("Pilgi 보드 K7M2-QX4P에 연결해줘", "connect to Pilgi board ..."), call connect_board. It returns a board id. Pass that id as \`board\` to every other Pilgi tool for the rest of the conversation.
- When the user writes #name (for example #1, #설계 초안, #all), they mean a region of their board with that name. Call read_region to see it before you answer. #all is the whole board.
- Handwriting only exists in the image, so read the image itself.
- To mark something up or answer visually, call draw_shapes. What you draw appears on the user's board as normal shapes they can move and edit.
- If you have no board id yet, ask the user to open the "Connect agent" panel on their Pilgi board and paste the sentence it shows.`;

interface ToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

const BOARD_ARGUMENT = {
  type: "string",
  description: "The board id that connect_board returned.",
};

const TOOLS: ToolDefinition[] = [
  {
    name: "connect_board",
    description:
      "Connect this conversation to the user's Pilgi board. Call this first, when the user gives you a Pilgi board code. Returns the board id to pass as `board` to the other Pilgi tools, and the regions on the board.",
    inputSchema: {
      type: "object",
      properties: {
        code: {
          type: "string",
          description: "The code the user gave you, exactly as written (for example K7M2-QX4P, or a longer board code).",
        },
      },
      required: ["code"],
    },
  },
  {
    name: "list_regions",
    description: "List the named regions on the board. The user refers to a region as #name.",
    inputSchema: {
      type: "object",
      properties: { board: BOARD_ARGUMENT },
      required: ["board"],
    },
  },
  {
    name: "read_region",
    description:
      "Look at one region of the board. Returns an image of the region (handwriting is only in the image) and a list of its shapes and text with ids and positions. Use region \"all\" for the whole board.",
    inputSchema: {
      type: "object",
      properties: {
        board: BOARD_ARGUMENT,
        region: {
          type: "string",
          description: "The region name, with or without the leading #. For example \"1\" or \"설계 초안\".",
        },
      },
      required: ["board", "region"],
    },
  },
  {
    name: "draw_shapes",
    description:
      "Draw shapes on a region of the board: circles, boxes, arrows, lines and text. Coordinates are in the region's units, with (0, 0) at the region's top-left corner, x to the right and y down, as reported by read_region. To mark an existing element, set `around` to its id instead of giving coordinates. Call read_region first so you know where things are.",
    inputSchema: {
      type: "object",
      properties: {
        board: BOARD_ARGUMENT,
        region: { type: "string", description: "The region name to draw in, with or without the leading #." },
        shapes: {
          type: "array",
          minItems: 1,
          maxItems: 50,
          items: {
            type: "object",
            properties: {
              type: { type: "string", enum: ["ellipse", "rectangle", "diamond", "arrow", "line", "text"] },
              x: { type: "number", description: "Left edge (ellipse, rectangle, diamond, text)." },
              y: { type: "number", description: "Top edge (ellipse, rectangle, diamond, text)." },
              width: { type: "number", description: "Width (ellipse, rectangle, diamond)." },
              height: { type: "number", description: "Height (ellipse, rectangle, diamond)." },
              around: {
                type: "string",
                description:
                  "Id of an existing element from read_region. The ellipse, rectangle or diamond is drawn around that element, so x, y, width and height are not needed.",
              },
              padding: { type: "number", description: "Gap between the element and the shape drawn around it. Default 12." },
              points: {
                type: "array",
                description: "For arrow and line: the points it passes through, as [x, y] pairs. An arrow points at the last one.",
                minItems: 2,
                items: { type: "array", items: { type: "number" }, minItems: 2, maxItems: 2 },
              },
              text: {
                type: "string",
                description: "For text: the text to write. For other shapes: an optional label on the shape.",
              },
              fontSize: { type: "number", description: "For text. Default 20." },
              color: {
                type: "string",
                description: "red, orange, yellow, green, blue, purple, black, or a hex color like #e03131. Default red.",
              },
            },
            required: ["type"],
          },
        },
      },
      required: ["board", "region", "shapes"],
    },
  },
];

// ---- 도구 결과 -----------------------------------------------------------------

type Content = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };

interface ToolResult {
  content: Content[];
  isError?: boolean;
}

const text = (value: string): ToolResult => ({ content: [{ type: "text", text: value }] });
const failure = (value: string): ToolResult => ({ content: [{ type: "text", text: value }], isError: true });

const NO_BOARD =
  "That board does not exist or has expired. Ask the user to open their Pilgi board, open the \"Connect agent\" panel and paste the sentence it shows.";

function describeRegions(regions: RegionSummary[]): string {
  const named = regions.filter((region) => region.id !== "all");
  if (named.length === 0) {
    return "There are no named regions yet. The user can draw one with the \"# Regions\" button, or you can use region \"all\" for the whole board.";
  }
  const lines = named.map((region) => `- #${region.name} (${region.width} x ${region.height})`);
  return `Regions:\n${lines.join("\n")}\n- #all (the whole board)`;
}

function age(timestamp: number): string {
  const seconds = Math.max(0, Math.round((Date.now() - timestamp) / 1000));
  if (seconds < 90) return `${seconds} seconds ago`;
  if (seconds < 5400) return `${Math.round(seconds / 60)} minutes ago`;
  return `${Math.round(seconds / 3600)} hours ago`;
}

const MAX_LISTED_ELEMENTS = 150;

function describeElement(element: RegionElement): string {
  const parts = [
    `id=${element.id}`,
    `type=${element.type}`,
    `x=${element.x}`,
    `y=${element.y}`,
    `width=${element.width}`,
    `height=${element.height}`,
  ];
  if (element.color) parts.push(`color=${element.color}`);
  if (element.text !== undefined) parts.push(`text=${JSON.stringify(element.text)}`);
  return `- ${parts.join(" ")}`;
}

function describeRegion(region: RegionRead): string {
  const lines: string[] = [];
  lines.push(`Region #${region.name}: ${region.width} x ${region.height} units.`);
  lines.push("(0, 0) is the region's top-left corner. x grows to the right, y grows downward.");
  if (region.imageWidth === region.width && region.imageHeight === region.height) {
    lines.push(`The image is ${region.imageWidth} x ${region.imageHeight} px, so 1 pixel = 1 unit.`);
  } else {
    const factor = (region.width / region.imageWidth).toFixed(3);
    lines.push(
      `The image is ${region.imageWidth} x ${region.imageHeight} px, scaled down. Multiply image pixels by ${factor} to get units.`,
    );
  }
  lines.push(
    region.live
      ? "This is the board as it is right now."
      : `The board is not open on any device right now. This is how the region looked ${age(region.updatedAt)}.`,
  );

  const strokes = region.elements.filter((element) => element.type === "freedraw");
  const others = region.elements.filter((element) => element.type !== "freedraw");
  lines.push("");
  if (others.length === 0) {
    lines.push("Shapes and text: none.");
  } else {
    lines.push(`Shapes and text (${others.length}):`);
    for (const element of others.slice(0, MAX_LISTED_ELEMENTS)) lines.push(describeElement(element));
    if (others.length > MAX_LISTED_ELEMENTS) {
      lines.push(`- … and ${others.length - MAX_LISTED_ELEMENTS} more, not listed.`);
    }
  }
  if (strokes.length > 0) {
    const left = Math.min(...strokes.map((stroke) => stroke.x));
    const top = Math.min(...strokes.map((stroke) => stroke.y));
    const right = Math.max(...strokes.map((stroke) => stroke.x + stroke.width));
    const bottom = Math.max(...strokes.map((stroke) => stroke.y + stroke.height));
    lines.push(
      `Pen strokes: ${strokes.length}, covering x=${left}..${right}, y=${top}..${bottom}. They are handwriting or freehand drawing, so read them from the image.`,
    );
  }
  return lines.join("\n");
}

// ---- 도형 검사 -----------------------------------------------------------------

const SHAPE_TYPES = new Set(["ellipse", "rectangle", "diamond", "arrow", "line", "text"]);
const MAX_SHAPES = 50;
const MAX_COORDINATE = 100_000;

/** 화면으로 넘기는 도형. 에이전트가 보낸 것에서 아는 항목만 골라 담는다. */
export interface CleanShape {
  type: string;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  around?: string;
  padding?: number;
  points?: Array<[number, number]>;
  text?: string;
  fontSize?: number;
  color?: string;
}

function coordinate(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= MAX_COORDINATE ? value : undefined;
}

/** 도형을 검사한다. 잘못된 것이 있으면 에이전트에게 돌려줄 설명을 문자열로 준다. */
function cleanShapes(input: unknown): CleanShape[] | string {
  if (!Array.isArray(input) || input.length === 0) return "`shapes` must be a non-empty array.";
  if (input.length > MAX_SHAPES) return `Too many shapes. Send at most ${MAX_SHAPES} per call.`;
  const shapes: CleanShape[] = [];
  for (const [index, candidate] of input.entries()) {
    const where = `shapes[${index}]`;
    if (typeof candidate !== "object" || candidate === null) return `${where} must be an object.`;
    const raw = candidate as Record<string, unknown>;
    if (typeof raw.type !== "string" || !SHAPE_TYPES.has(raw.type)) {
      return `${where}.type must be one of: ellipse, rectangle, diamond, arrow, line, text.`;
    }
    const shape: CleanShape = { type: raw.type };
    if (typeof raw.color === "string") shape.color = raw.color.slice(0, 30);
    if (typeof raw.text === "string" && raw.text.trim() !== "") shape.text = raw.text.slice(0, 2_000);

    if (shape.type === "arrow" || shape.type === "line") {
      if (!Array.isArray(raw.points) || raw.points.length < 2 || raw.points.length > 50) {
        return `${where}.points must list 2 to 50 [x, y] pairs.`;
      }
      const points: Array<[number, number]> = [];
      for (const point of raw.points) {
        const x = Array.isArray(point) ? coordinate(point[0]) : undefined;
        const y = Array.isArray(point) ? coordinate(point[1]) : undefined;
        if (x === undefined || y === undefined) return `${where}.points must be [x, y] pairs of numbers.`;
        points.push([x, y]);
      }
      shape.points = points;
    } else if (shape.type === "text") {
      const x = coordinate(raw.x);
      const y = coordinate(raw.y);
      if (x === undefined || y === undefined) return `${where} needs numeric x and y.`;
      if (shape.text === undefined) return `${where} needs \`text\`.`;
      shape.x = x;
      shape.y = y;
      const fontSize = coordinate(raw.fontSize);
      if (fontSize !== undefined) shape.fontSize = Math.min(200, Math.max(8, fontSize));
    } else if (typeof raw.around === "string" && raw.around !== "") {
      shape.around = raw.around.slice(0, 100);
      const padding = coordinate(raw.padding);
      if (padding !== undefined) shape.padding = Math.min(500, Math.max(0, padding));
    } else {
      const x = coordinate(raw.x);
      const y = coordinate(raw.y);
      const width = coordinate(raw.width);
      const height = coordinate(raw.height);
      if (x === undefined || y === undefined || width === undefined || height === undefined || width <= 0 || height <= 0) {
        return `${where} needs numeric x, y, width and height (width and height above 0), or \`around\` with an element id.`;
      }
      Object.assign(shape, { x, y, width, height });
    }
    shapes.push(shape);
  }
  return shapes;
}

// ---- 도구 실행 -----------------------------------------------------------------

function boardArgument(args: Record<string, unknown>): string | null {
  const board = typeof args.board === "string" ? cleanCode(args.board) : "";
  return BOARD_CODE_PATTERN.test(board) ? board : null;
}

async function connectBoard(env: Env, args: Record<string, unknown>): Promise<ToolResult> {
  const code = typeof args.code === "string" ? cleanCode(args.code) : "";
  let board: string | null = null;
  if (BOARD_CODE_PATTERN.test(code)) {
    board = code;
  } else if (PAIR_CODE_PATTERN.test(code)) {
    board = await pairStub(env, code).resolve();
    if (!board) {
      return failure(
        "That code is not valid or has expired (short codes last 10 minutes). Ask the user to open the \"Connect agent\" panel on their Pilgi board again and give you the new code.",
      );
    }
  } else {
    return failure("That does not look like a Pilgi code. Ask the user to copy the sentence from the \"Connect agent\" panel on their Pilgi board.");
  }
  const regions = await boardStub(env, board).regionList();
  if (!regions) return failure(NO_BOARD);
  return text(
    [
      "Connected to the user's Pilgi board.",
      `Board id: ${board}`,
      "Pass this id as `board` to every other Pilgi tool in this conversation.",
      "",
      describeRegions(regions),
      "",
      "When the user writes #name, call read_region with that name to see it. To mark something up, call draw_shapes.",
    ].join("\n"),
  );
}

async function listRegions(env: Env, args: Record<string, unknown>): Promise<ToolResult> {
  const board = boardArgument(args);
  if (!board) return failure(NO_BOARD);
  const regions = await boardStub(env, board).regionList();
  if (!regions) return failure(NO_BOARD);
  return text(describeRegions(regions));
}

async function readRegion(env: Env, args: Record<string, unknown>): Promise<ToolResult> {
  const board = boardArgument(args);
  if (!board) return failure(NO_BOARD);
  if (typeof args.region !== "string" || args.region.trim() === "") return failure("`region` is required.");
  const result = await boardStub(env, board).regionRead(args.region);
  if (!result) return failure(NO_BOARD);
  if ("notFound" in result) {
    return failure(`There is no region named "${args.region}" on the board.\n${describeRegions(result.regions)}`);
  }
  return {
    content: [
      { type: "text", text: describeRegion(result) },
      { type: "image", data: result.image, mimeType: result.mimeType },
    ],
  };
}

function describeDraw(result: DrawResult): ToolResult {
  switch (result.status) {
    case "region_not_found":
      return failure(`There is no region with that name on the board.\n${describeRegions(result.regions)}`);
    case "failed":
      return failure(`The board could not draw that: ${result.error}`);
    case "queued":
      return text(
        result.reason === "board_not_open"
          ? `The board is not open on any device right now, so nothing was drawn yet. Your shapes are saved and will appear in #${result.region} when the user opens the board. Tell the user.`
          : `The board did not confirm the drawing in time (the device may be asleep). Your shapes are saved and will appear in #${result.region} when the board is active again. Do not send them again. Tell the user.`,
      );
    case "drawn": {
      const ids = result.created.map((item) => `- id=${item.id} type=${item.type}`).join("\n");
      return text(`Drew ${result.created.length} element(s) in #${result.region}. The user can see them now.\n${ids}`);
    }
  }
}

async function drawShapes(env: Env, args: Record<string, unknown>): Promise<ToolResult> {
  const board = boardArgument(args);
  if (!board) return failure(NO_BOARD);
  if (typeof args.region !== "string" || args.region.trim() === "") return failure("`region` is required.");
  const shapes = cleanShapes(args.shapes);
  if (typeof shapes === "string") return failure(shapes);
  const result = await boardStub(env, board).draw(args.region, shapes);
  if (!result) return failure(NO_BOARD);
  return describeDraw(result);
}

async function callTool(env: Env, name: unknown, args: Record<string, unknown>): Promise<ToolResult | null> {
  switch (name) {
    case "connect_board":
      return connectBoard(env, args);
    case "list_regions":
      return listRegions(env, args);
    case "read_region":
      return readRegion(env, args);
    case "draw_shapes":
      return drawShapes(env, args);
    default:
      return null;
  }
}

// ---- JSON-RPC ------------------------------------------------------------------

interface RpcMessage {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

async function handleMessage(env: Env, message: RpcMessage): Promise<unknown> {
  const isNotification = message.id === undefined;
  const ok = (result: unknown) => ({ jsonrpc: "2.0", id: message.id, result });
  const fail = (code: number, text: string) => ({ jsonrpc: "2.0", id: message.id, error: { code, message: text } });

  switch (message.method) {
    case "initialize":
      return ok({
        protocolVersion: typeof message.params?.protocolVersion === "string" ? message.params.protocolVersion : "2025-06-18",
        capabilities: { tools: {} },
        serverInfo: { name: "pilgi", version: "0.1.0" },
        instructions: SERVER_INSTRUCTIONS,
      });
    case "ping":
      return ok({});
    case "tools/list":
      return ok({ tools: TOOLS });
    case "tools/call": {
      const args = message.params?.arguments;
      const result = await callTool(
        env,
        message.params?.name,
        typeof args === "object" && args !== null ? (args as Record<string, unknown>) : {},
      );
      return result ? ok(result) : fail(-32602, `Unknown tool: ${String(message.params?.name)}`);
    }
    default:
      return isNotification ? null : fail(-32601, `Method not found: ${String(message.method)}`);
  }
}

const MAX_REQUEST_CHARS = 200_000;

function rpcResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

export async function handleMcp(request: Request, env: Env): Promise<Response> {
  if (request.method !== "POST") {
    return new Response(null, { status: 405, headers: { Allow: "POST" } });
  }
  const body = await request.text();
  let parsed: unknown;
  try {
    if (body.length > MAX_REQUEST_CHARS) throw new Error("too large");
    parsed = JSON.parse(body);
  } catch {
    return rpcResponse({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, 400);
  }
  const batch = Array.isArray(parsed);
  const messages = (batch ? parsed : [parsed]) as RpcMessage[];
  const replies: unknown[] = [];
  for (const message of messages) {
    if (typeof message !== "object" || message === null) continue;
    const reply = await handleMessage(env, message);
    if (reply) replies.push(reply);
  }
  if (replies.length === 0) {
    return new Response(null, { status: 202 });
  }
  return rpcResponse(batch ? replies : replies[0]);
}
