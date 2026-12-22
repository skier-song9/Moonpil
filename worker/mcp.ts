import type { AgentAction, DrawResult, RegionElement, RegionRead, RegionSummary } from "./board";
import { DRAWING_GUIDE } from "./guide";
import {
  ANCHORS,
  ARROWHEADS,
  FILL_STYLES,
  MAX_EDITS,
  MAX_MERMAID_CHARS,
  MAX_SHAPES,
  SHAPE_TYPES,
  STROKE_STYLES,
  cleanEdits,
  cleanShapes,
  coordinate,
} from "./shapes";
import { BOARD_CODE_PATTERN, PAIR_CODE_PATTERN, cleanCode } from "./codes";
import { boardStub, pairStub, type Env } from "./env";
import { QUOTA_MESSAGE_FOR_AGENTS, isQuotaError } from "./quota";

// MCP 서버. JSON-RPC를 Streamable HTTP로 받고, 요청 사이에 기억하는 상태가 없다.
// 에이전트는 connect_board로 받은 보드 id를 도구를 부를 때마다 함께 보낸다.
// 요청을 다루는 방식은 checks/mcp-image-check.mjs에서 Claude Code로 확인한 것과 같다.

const SERVER_INSTRUCTIONS = `Moonpil is a drawing board the user keeps open in a browser, often on an iPad with a pen. The user sketches and writes by hand there, and you can look at it and draw on it.

- When the user gives you a board code ("Moonpil 보드 K7M2-QX4P에 연결해줘", "connect to Moonpil board ..."), call connect_board. It returns a board id. Pass that id as \`board\` to every other Moonpil tool for the rest of the conversation.
- When the user writes #name (for example #1, #설계 초안, #all), they mean a region of their board with that name. Call read_region to see it before you answer. #all is the whole board.
- Handwriting only exists in the image, so read the image itself.
- Before you draw for the first time in a conversation, call drawing_guide once. It explains layout, sizes, colors and how to connect shapes.
- To mark up the user's work or draw shapes where you choose, call draw_shapes. To draw a whole flowchart or sequence diagram with automatic layout, call draw_diagram. To change or remove something that is already on the board, call edit_elements. Everything you draw appears on the user's board as normal shapes they can move and edit.
- If you have no board id yet, ask the user to open the "Connect agent" panel on their Moonpil board and paste the sentence it shows.`;

interface ToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

const BOARD_ARGUMENT = {
  type: "string",
  description: "The board id that connect_board returned.",
};

const PREVIEW_ARGUMENT = {
  type: "boolean",
  description: "Return a picture of the region after the change so you can check the result. Default true.",
};

const TOOLS: ToolDefinition[] = [
  {
    name: "connect_board",
    description:
      "Connect this conversation to the user's Moonpil board. Call this first, when the user gives you a Moonpil board code. Returns the board id to pass as `board` to the other Moonpil tools, and the regions on the board.",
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
    name: "drawing_guide",
    description:
      "How to draw well on a Moonpil board: layout, sizes, font sizes, colors, connecting shapes, marking up handwriting, and an example. Call this once per conversation, before your first draw_shapes or draw_diagram.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "draw_shapes",
    description:
      "Draw shapes on a region of the board: boxes, circles, diamonds, arrows, lines and text, with fill, outline style and labels. Coordinates are in the region's units, with (0, 0) at the region's top-left corner, x to the right and y down, as reported by read_region. To mark an existing element, set `around` to its id. To join two shapes, give an arrow `from` and `to` instead of points. Returns the ids of what was drawn and a picture of the region afterwards. Call read_region first so you know where things are, and drawing_guide once before your first drawing.",
    inputSchema: {
      type: "object",
      properties: {
        board: BOARD_ARGUMENT,
        region: { type: "string", description: "The region name to draw in, with or without the leading #. \"all\" is the whole board." },
        shapes: {
          type: "array",
          minItems: 1,
          maxItems: MAX_SHAPES,
          description: "Shapes in drawing order. Earlier shapes lie behind later ones.",
          items: {
            type: "object",
            properties: {
              type: { type: "string", enum: [...SHAPE_TYPES] },
              name: {
                type: "string",
                description: "A name you choose (for example \"api\"), so arrows in this call can point at this shape with from / to.",
              },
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
              from: {
                type: "string",
                description: "Arrow or line: where it starts. The name of a shape in this call, or the id of an element on the board. It attaches to the edge of that shape.",
              },
              to: { type: "string", description: "Arrow or line: where it ends. Same as `from`." },
              points: {
                type: "array",
                description: "Arrow or line that is not attached: the points it passes through, as [x, y] pairs. An arrow points at the last one.",
                items: { type: "array", items: { type: "number" }, minItems: 2, maxItems: 2 },
              },
              startArrowhead: { type: "string", enum: [...ARROWHEADS], description: "Default none." },
              endArrowhead: { type: "string", enum: [...ARROWHEADS], description: "Default arrow for an arrow, none for a line." },
              text: {
                type: "string",
                description: "For text: the text to write. For other shapes: a label, centered in the shape or on the arrow.",
              },
              fontSize: { type: "number", description: "Default 20. Do not go below 16." },
              anchor: {
                type: "string",
                enum: [...ANCHORS],
                description: "Text only: whether x is the left edge, the center or the right edge of the text. Default left.",
              },
              color: {
                type: "string",
                description:
                  "Outline or text color: black, red, orange, yellow, green, teal, blue, purple, pink, gray, or a hex color. Default black, or red with `around`.",
              },
              fill: {
                type: "string",
                description: "Background of a rectangle, ellipse or diamond. A color name gives a pastel tone; a hex color is used as is. Default none.",
              },
              textColor: { type: "string", description: "Color of the label. Default black on a filled shape, otherwise the outline color." },
              fillStyle: { type: "string", enum: [...FILL_STYLES], description: "Default solid." },
              strokeWidth: { type: "number", description: "1 thin, 2 normal (default), 4 bold." },
              strokeStyle: { type: "string", enum: [...STROKE_STYLES], description: "Default solid." },
              rounded: { type: "boolean", description: "Rounded corners for a rectangle or diamond; a curved path for a line with several points." },
              opacity: { type: "number", description: "10 to 100. Default 100. Use about 40 for a background zone behind other shapes." },
              roughness: { type: "number", description: "0 straight, 1 hand-drawn (default), 2 very sketchy." },
            },
            required: ["type"],
          },
        },
        preview: PREVIEW_ARGUMENT,
      },
      required: ["board", "region", "shapes"],
    },
  },
  {
    name: "draw_diagram",
    description:
      "Draw a diagram from Mermaid text. The layout is automatic, and the result is ordinary shapes and arrows the user can edit. Flowcharts (graph TD / LR, with subgraphs), sequence, class, state and ER diagrams become shapes. Other Mermaid diagram types (pie, gantt, mindmap and so on) are placed as one picture, which cannot be edited piece by piece; for those, prefer draw_shapes. Color nodes with Mermaid `style` or `classDef` lines. Use draw_shapes instead when you need to choose positions yourself. Returns the ids of what was drawn and a picture of the region afterwards.",
    inputSchema: {
      type: "object",
      properties: {
        board: BOARD_ARGUMENT,
        region: { type: "string", description: "The region name to draw in, with or without the leading #. \"all\" is the whole board." },
        mermaid: { type: "string", description: "The Mermaid definition, for example \"graph LR\\n  A[Client] --> B[Server]\"." },
        x: { type: "number", description: "Left edge of the diagram in the region's units. Leave out x and y to place it below what is already there." },
        y: { type: "number", description: "Top edge of the diagram in the region's units." },
        preview: PREVIEW_ARGUMENT,
      },
      required: ["board", "region", "mermaid"],
    },
  },
  {
    name: "edit_elements",
    description:
      "Change or delete elements that are already on the board, by id (ids come from read_region, draw_shapes and draw_diagram). Move, resize, change text, change color and style, or delete. Arrows attached to a shape you move follow it. Use this to fix or update an earlier drawing instead of drawing it again. Coordinates are in the units of the region you name. Returns a picture of the region afterwards.",
    inputSchema: {
      type: "object",
      properties: {
        board: BOARD_ARGUMENT,
        region: { type: "string", description: "The region whose coordinates you are using, with or without the leading #." },
        edits: {
          type: "array",
          minItems: 1,
          maxItems: MAX_EDITS,
          items: {
            type: "object",
            properties: {
              id: { type: "string", description: "Id of the element to change." },
              delete: { type: "boolean", description: "true to delete the element. Its label goes with it." },
              text: { type: "string", description: "New text. For a shape or an arrow this sets its label; an empty string removes the label." },
              x: { type: "number", description: "New left edge." },
              y: { type: "number", description: "New top edge." },
              width: { type: "number", description: "New width (rectangle, ellipse, diamond, image)." },
              height: { type: "number", description: "New height (rectangle, ellipse, diamond, image)." },
              color: { type: "string", description: "New outline or text color." },
              fill: { type: "string", description: "New background color, or \"none\"." },
              textColor: { type: "string", description: "New color of the label." },
              fontSize: { type: "number" },
              fillStyle: { type: "string", enum: [...FILL_STYLES] },
              strokeWidth: { type: "number" },
              strokeStyle: { type: "string", enum: [...STROKE_STYLES] },
              rounded: { type: "boolean" },
              opacity: { type: "number" },
            },
            required: ["id"],
          },
        },
        preview: PREVIEW_ARGUMENT,
      },
      required: ["board", "region", "edits"],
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

// 보드 하나에 도구 호출이 너무 잦을 때 (worker/board.ts의 AGENT_CALLS).
const RATE_LIMITED = "Too many requests to this board in a short time, so this call was refused and nothing was changed. Wait about a minute, then try again.";

const NO_BOARD =
  "That board does not exist or has expired. Ask the user to open their Moonpil board, open the \"Connect agent\" panel and paste the sentence it shows.";

const EMPTY_BOARD =
  "The board is empty: nothing has been drawn on it yet, so there is no image. You can draw on it with region \"all\". Coordinates start at (0, 0), x grows to the right and y grows downward; the user's screen shows roughly 1200 x 700 units from there.";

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
  if (element.fill) parts.push(`fill=${element.fill}`);
  if (element.strokeStyle) parts.push(`strokeStyle=${element.strokeStyle}`);
  if (element.from) parts.push(`from=${element.from}`);
  if (element.to) parts.push(`to=${element.to}`);
  if (element.fontSize) parts.push(`fontSize=${element.fontSize}`);
  if (element.text !== undefined) parts.push(`text=${JSON.stringify(element.text)}`);
  if (element.agent) parts.push("by=agent");
  return `- ${parts.join(" ")}`;
}

function describeRegion(region: RegionRead): string {
  const lines: string[] = [];
  lines.push(`Region #${region.name}: ${region.width} x ${region.height} units.`);
  const shifted = region.offsetX !== 0 || region.offsetY !== 0;
  const sameScale = region.imageWidth === region.width && region.imageHeight === region.height;
  const factor = (region.width / region.imageWidth).toFixed(3);
  if (!shifted) {
    lines.push("(0, 0) is the region's top-left corner. x grows to the right, y grows downward.");
    lines.push(
      sameScale
        ? `The image is ${region.imageWidth} x ${region.imageHeight} px, so 1 pixel = 1 unit.`
        : `The image is ${region.imageWidth} x ${region.imageHeight} px, scaled down. Multiply image pixels by ${factor} to get units.`,
    );
  } else {
    // 보드 전체: 내용이 왼쪽이나 위로 늘어도 좌표의 기준은 그대로 두었다. 이미지가 그 기준에서 어디인지 알려 준다.
    lines.push(
      `Coordinates are the same as before: the board has grown, but (0, 0) has not moved. The image's top-left corner is at (${region.offsetX}, ${region.offsetY}). x grows to the right, y grows downward.`,
    );
    lines.push(
      sameScale
        ? `The image is ${region.imageWidth} x ${region.imageHeight} px at 1 pixel = 1 unit, so a point at pixel (px, py) is at (px + ${region.offsetX}, py + ${region.offsetY}).`
        : `The image is ${region.imageWidth} x ${region.imageHeight} px, scaled down. A point at pixel (px, py) is at (px x ${factor} + ${region.offsetX}, py x ${factor} + ${region.offsetY}).`,
    );
  }
  lines.push(
    region.live
      ? "This is the board as it is right now."
      : `The board is not open on any device right now. This is how the region looked ${age(region.updatedAt)}.`,
  );
  if (!region.live && region.newerChanges) {
    lines.push(
      "The board was changed after this picture was taken, so the user's latest strokes may be missing from it. If they matter, ask the user to open the board (or wake the device) and then read the region again.",
    );
  }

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
        "That code is not valid or has expired (short codes last 10 minutes). Ask the user to open the \"Connect agent\" panel on their Moonpil board again and give you the new code.",
      );
    }
  } else {
    return failure("That does not look like a Moonpil code. Ask the user to copy the sentence from the \"Connect agent\" panel on their Moonpil board.");
  }
  const regions = await boardStub(env, board).regionList();
  if (!regions) return failure(NO_BOARD);
  if ("rateLimited" in regions) return failure(RATE_LIMITED);
  return text(
    [
      "Connected to the user's Moonpil board.",
      `Board id: ${board}`,
      "Pass this id as `board` to every other Moonpil tool in this conversation.",
      "",
      describeRegions(regions),
      "",
      "When the user writes #name, call read_region with that name to see it. Before your first drawing, call drawing_guide once.",
    ].join("\n"),
  );
}

async function listRegions(env: Env, args: Record<string, unknown>): Promise<ToolResult> {
  const board = boardArgument(args);
  if (!board) return failure(NO_BOARD);
  const regions = await boardStub(env, board).regionList();
  if (!regions) return failure(NO_BOARD);
  if ("rateLimited" in regions) return failure(RATE_LIMITED);
  return text(describeRegions(regions));
}

async function readRegion(env: Env, args: Record<string, unknown>): Promise<ToolResult> {
  const board = boardArgument(args);
  if (!board) return failure(NO_BOARD);
  if (typeof args.region !== "string" || args.region.trim() === "") return failure("`region` is required.");
  // 에이전트가 읽겠다고 부른 것만 "읽었다"로 센다. 그린 뒤에 결과를 보여 주려고 읽는 것(describeDraw)은 세지 않는다.
  const result = await boardStub(env, board).regionRead(args.region, true);
  if (!result) return failure(NO_BOARD);
  if ("rateLimited" in result) return failure(RATE_LIMITED);
  if ("notFound" in result) {
    return failure(`There is no region named "${args.region}" on the board.\n${describeRegions(result.regions)}`);
  }
  if ("empty" in result) return text(EMPTY_BOARD);
  return {
    content: [
      { type: "text", text: describeRegion(result) },
      { type: "image", data: result.image, mimeType: result.mimeType },
    ],
  };
}

/** 그리거나 고친 결과를 에이전트에게 알린다. 그려졌으면 영역의 지금 모습을 함께 돌려준다. */
async function describeDraw(
  env: Env,
  board: string,
  args: Record<string, unknown>,
  result: DrawResult,
  what: "shapes" | "diagram" | "edit",
): Promise<ToolResult> {
  const noun = what === "edit" ? "changes" : what === "diagram" ? "diagram" : "shapes";
  switch (result.status) {
    case "region_not_found":
      return failure(`There is no region with that name on the board.\n${describeRegions(result.regions)}`);
    case "failed":
      return failure(`The board could not do that, and nothing was changed: ${result.error}`);
    case "queued":
      return text(
        result.reason === "board_not_open"
          ? `The board is not open on any device right now, so nothing has happened yet. Your ${noun} are saved and will be applied in #${result.region} when the user opens the board. Tell the user.`
          : `The board did not confirm in time (the device may be asleep). Your ${noun} are saved and will be applied in #${result.region} when the board is active again. Do not send them again. Tell the user.`,
      );
    case "drawn": {
      const lines: string[] = [];
      if (what === "edit") {
        lines.push(`Changed ${result.changed} and deleted ${result.deleted} element(s). The user can see it now.`);
      } else {
        lines.push(`Drew ${result.created.length} element(s) in #${result.region}. The user can see them now.`);
        for (const item of result.created.slice(0, MAX_LISTED_ELEMENTS)) {
          lines.push(`- ${item.name ? `${item.name} -> ` : ""}id=${item.id} type=${item.type}`);
        }
        if (result.created.some((item) => item.name)) {
          lines.push("The names were only for this call. From now on use the ids.");
        }
        if (what === "diagram" && result.created.length > 0 && result.created.every((item) => item.type === "image")) {
          lines.push(
            "This kind of Mermaid diagram could not be turned into shapes, so it was placed as one picture. You can move, resize or delete it, but not edit its parts. If the user needs to edit it, delete it and draw it with draw_shapes.",
          );
        }
        if (result.outside > 0) {
          // 영역에 안 들어간 것은 아래의 영역 이미지에 보이지 않는다. 모르고 지나가지 않게 알려 준다.
          lines.push(
            `${result.outside} of them did not fit inside #${result.region} and lie outside its border, so they are missing from the picture of #${result.region}. Read region "all" to see them, then move or resize them with edit_elements, or tell the user the region is too small.`,
          );
        }
      }
      if (args.preview === false) return text(lines.join("\n"));
      // 그린 뒤의 모습을 돌려줘서, 에이전트가 겹치거나 어긋난 곳을 보고 고칠 수 있게 한다.
      const after = await boardStub(env, board).regionRead(result.region);
      if (!after || "notFound" in after || "empty" in after || "rateLimited" in after) return text(lines.join("\n"));
      lines.push("", "This is the region now. Check it for overlaps, clipped text and anything covering the user's work, and fix problems with edit_elements.", "");
      return {
        content: [
          { type: "text", text: `${lines.join("\n")}${describeRegion(after)}` },
          { type: "image", data: after.image, mimeType: after.mimeType },
        ],
      };
    }
  }
}

async function runAction(
  env: Env,
  args: Record<string, unknown>,
  action: AgentAction | string,
): Promise<ToolResult> {
  const board = boardArgument(args);
  if (!board) return failure(NO_BOARD);
  if (typeof args.region !== "string" || args.region.trim() === "") return failure("`region` is required.");
  if (typeof action === "string") return failure(action);
  const result = await boardStub(env, board).draw(args.region, action);
  if (!result) return failure(NO_BOARD);
  if ("rateLimited" in result) return failure(RATE_LIMITED);
  return describeDraw(env, board, args, result, action.kind);
}

function drawShapes(env: Env, args: Record<string, unknown>): Promise<ToolResult> {
  const shapes = cleanShapes(args.shapes);
  return runAction(env, args, typeof shapes === "string" ? shapes : { kind: "shapes", shapes });
}

function drawDiagram(env: Env, args: Record<string, unknown>): Promise<ToolResult> {
  const mermaid = typeof args.mermaid === "string" ? args.mermaid.trim() : "";
  if (mermaid === "") return runAction(env, args, "`mermaid` is required.");
  if (mermaid.length > MAX_MERMAID_CHARS) return runAction(env, args, `The diagram is too long (at most ${MAX_MERMAID_CHARS} characters).`);
  const x = coordinate(args.x);
  const y = coordinate(args.y);
  if ((x === undefined) !== (y === undefined)) return runAction(env, args, "Give both x and y, or neither.");
  return runAction(env, args, { kind: "diagram", mermaid, ...(x !== undefined && y !== undefined ? { x, y } : {}) });
}

function editElements(env: Env, args: Record<string, unknown>): Promise<ToolResult> {
  const edits = cleanEdits(args.edits);
  return runAction(env, args, typeof edits === "string" ? edits : { kind: "edit", edits });
}

async function callTool(env: Env, name: unknown, args: Record<string, unknown>): Promise<ToolResult | null> {
  switch (name) {
    case "connect_board":
      return connectBoard(env, args);
    case "list_regions":
      return listRegions(env, args);
    case "read_region":
      return readRegion(env, args);
    case "drawing_guide":
      return text(DRAWING_GUIDE);
    case "draw_shapes":
      return drawShapes(env, args);
    case "draw_diagram":
      return drawDiagram(env, args);
    case "edit_elements":
      return editElements(env, args);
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
        serverInfo: { name: "moonpil", version: "0.1.0" },
        instructions: SERVER_INSTRUCTIONS,
      });
    case "ping":
      return ok({});
    case "tools/list":
      return ok({ tools: TOOLS });
    case "tools/call": {
      const args = message.params?.arguments;
      let result: ToolResult | null;
      try {
        result = await callTool(
          env,
          message.params?.name,
          typeof args === "object" && args !== null ? (args as Record<string, unknown>) : {},
        );
      } catch (error) {
        if (!isQuotaError(error)) throw error;
        result = failure(QUOTA_MESSAGE_FOR_AGENTS);
      }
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
