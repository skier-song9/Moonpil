// 사전 확인 1번: MCP 도구가 돌려준 이미지가 에이전트의 모델에게 전달되는가.
//
// 의존성 없이 도는 작은 MCP 서버(Streamable HTTP)다. 도구를 부를 때마다
// 무작위 네 자리 숫자를 그린 PNG를 돌려주고, 정답은 이 터미널에만 찍는다.
// 에이전트가 그 숫자를 맞히면 이미지가 모델에게 전달된 것이다.
//
// 실행:  node checks/mcp-image-check.mjs
// 등록:  claude mcp add --transport http moonpil-check http://127.0.0.1:8787/mcp
// 정리:  claude mcp remove moonpil-check

import http from "node:http";
import zlib from "node:zlib";

const PORT = Number(process.env.PORT || 8787);

// ---- 숫자 PNG 만들기 -------------------------------------------------------

const FONT = {
  0: ["01110", "10001", "10011", "10101", "11001", "10001", "01110"],
  1: ["00100", "01100", "00100", "00100", "00100", "00100", "01110"],
  2: ["01110", "10001", "00001", "00010", "00100", "01000", "11111"],
  3: ["11110", "00001", "00001", "01110", "00001", "00001", "11110"],
  4: ["00010", "00110", "01010", "10010", "11111", "00010", "00010"],
  5: ["11111", "10000", "11110", "00001", "00001", "10001", "01110"],
  6: ["00110", "01000", "10000", "11110", "10001", "10001", "01110"],
  7: ["11111", "00001", "00010", "00100", "01000", "01000", "01000"],
  8: ["01110", "10001", "10001", "01110", "10001", "10001", "01110"],
  9: ["01110", "10001", "10001", "01111", "00001", "00010", "01100"],
};

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const head = Buffer.alloc(4);
  head.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const tail = Buffer.alloc(4);
  tail.writeUInt32BE(crc32(body));
  return Buffer.concat([head, body, tail]);
}

function digitsPng(text) {
  const scale = 24;
  const margin = 24;
  const width = margin * 2 + text.length * 6 * scale - scale;
  const height = margin * 2 + 7 * scale;
  const rows = [];
  for (let y = 0; y < height; y++) {
    const row = Buffer.alloc(1 + width, 255); // 흰 바탕
    row[0] = 0; // PNG 필터 없음
    const gy = Math.floor((y - margin) / scale);
    if (y >= margin && gy < 7) {
      for (let i = 0; i < text.length; i++) {
        const glyph = FONT[text[i]];
        for (let gx = 0; gx < 5; gx++) {
          if (glyph[gy][gx] !== "1") continue;
          const x0 = margin + (i * 6 + gx) * scale;
          row.fill(0, 1 + x0, 1 + x0 + scale); // 검은 점
        }
      }
    }
    rows.push(row);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // 비트 깊이
  ihdr[9] = 0; // 회색조
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(Buffer.concat(rows))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

// ---- 도구 ------------------------------------------------------------------

function secretImage(toolName) {
  const secret = String(Math.floor(1000 + Math.random() * 9000));
  console.log(`[정답] ${toolName} → ${secret}`);
  return { type: "image", data: digitsPng(secret).toString("base64"), mimeType: "image/png" };
}

const NO_ARGS = { type: "object", properties: {} };

const TOOLS = [
  {
    name: "image_only",
    description: "Returns only a PNG image that shows a four-digit number.",
    inputSchema: NO_ARGS,
    run: () => ({ content: [secretImage("image_only")] }),
  },
  {
    name: "image_with_text",
    description: "Returns a text block and a PNG image that shows a four-digit number.",
    inputSchema: NO_ARGS,
    run: () => ({
      content: [
        { type: "text", text: "The number is only in the image, not in this text." },
        secretImage("image_with_text"),
      ],
    }),
  },
  {
    name: "image_with_structured",
    description: "Returns a PNG image that shows a four-digit number, plus structuredContent.",
    inputSchema: NO_ARGS,
    run: () => ({
      content: [secretImage("image_with_structured")],
      structuredContent: { elements: [{ id: "el-1", type: "ellipse", x: 10, y: 20 }] },
    }),
  },
];

// ---- MCP (JSON-RPC over Streamable HTTP, 상태 없음) -------------------------

function handle(msg) {
  const isNotification = msg.id === undefined;
  const ok = (result) => ({ jsonrpc: "2.0", id: msg.id, result });
  const fail = (code, message) => ({ jsonrpc: "2.0", id: msg.id, error: { code, message } });

  switch (msg.method) {
    case "initialize":
      return ok({
        protocolVersion: msg.params?.protocolVersion ?? "2025-06-18",
        capabilities: { tools: {} },
        serverInfo: { name: "moonpil-check", version: "0.0.1" },
      });
    case "ping":
      return ok({});
    case "tools/list":
      return ok({ tools: TOOLS.map(({ run, ...tool }) => tool) });
    case "tools/call": {
      const tool = TOOLS.find((t) => t.name === msg.params?.name);
      return tool ? ok(tool.run()) : fail(-32602, `Unknown tool: ${msg.params?.name}`);
    }
    default:
      return isNotification ? null : fail(-32601, `Method not found: ${msg.method}`);
  }
}

const server = http.createServer((req, res) => {
  const path = new URL(req.url, "http://localhost").pathname;
  if (path !== "/mcp") {
    res.writeHead(404).end();
    return;
  }
  if (req.method !== "POST") {
    res.writeHead(405, { Allow: "POST" }).end();
    return;
  }
  let body = "";
  req.on("data", (part) => (body += part));
  req.on("end", () => {
    let parsed;
    try {
      parsed = JSON.parse(body);
    } catch {
      res.writeHead(400, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }));
      return;
    }
    const batch = Array.isArray(parsed);
    const replies = (batch ? parsed : [parsed]).map(handle).filter(Boolean);
    if (replies.length === 0) {
      res.writeHead(202).end();
      return;
    }
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify(batch ? replies : replies[0]));
  });
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`moonpil-check MCP 서버: http://127.0.0.1:${PORT}/mcp`);
  console.log("도구가 불릴 때마다 아래에 정답이 찍힌다. 끝내려면 Ctrl+C.");
});
