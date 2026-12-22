<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="brand/logo-dark.png">
  <img src="public/logo.png" alt="MoonO, the green octopus of Moonpil, holding a red pen and a fountain pen nib" width="220">
</picture>

# Moonpil

**A hand-drawing board you share with your AI agent.**<br>
Sketch with a pen. Your agent reads what you drew and draws back.

[![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-2E7D32)](LICENSE)
[![MCP server](https://img.shields.io/badge/MCP-server-2E7D32)](#mcp-tools)
[![Built on Excalidraw](https://img.shields.io/badge/built%20on-Excalidraw-2E7D32)](https://github.com/excalidraw/excalidraw)

**English** · [한국어](README.ko.md)

[**Open a board**](https://moonpil.com) · [Quick start](#quick-start) · [Report an issue](https://github.com/skier-song9/Moonpil/issues/new)

</div>

![A Moonpil board. In black, a hand-drawn diagram from client to API to DB with the note "slow when busy... why?". In red, the agent has circled the DB and written "Every request reads the DB. Put a cache here."](docs/images/board-en.png)

<p align="center"><sub>Black is what you draw. Red is what the agent adds through MCP.</sub></p>

## Why Moonpil

Some ideas are quicker to draw than to type. But an agent in your terminal can't see your sketch, and a screenshot only goes one way.

Moonpil puts you and your agent on the same board. You can write on an iPad while the agent runs on your laptop. Name a part of the board in the chat, as in `#1`, and the agent looks at it. What the agent draws shows up on your board, as shapes you can move and edit.

## Features

- **No account.** Open [moonpil.com](https://moonpil.com), press one button and start drawing.
- **Two devices, one board.** Connect with an 8-character code, so the board and the agent don't have to be on the same device.
- **Regions.** Wrap any part of the board in a region and refer to it by `#name`. `#all` is the whole board.
- **The agent draws back.** It can circle things, write notes, connect boxes with arrows, and fix or erase what is already there.
- **Diagrams from Mermaid.** Flowcharts, sequence, class, state and ER diagrams become shapes you can edit.
- **Images and shape libraries.** Add your own images, use the built-in shapes, or get more from the public Excalidraw libraries.
- **Save to a file.** Download a board and open it again later on a new one.
- **English and Korean**, in light and dark themes.

## Quick start

You need [Claude Code](https://claude.com/claude-code) on your computer. There is nothing else to install.

**1. Add Moonpil to Claude Code.** You only do this once.

```sh
claude mcp add --scope user --transport http moonpil https://moonpil.com/mcp
```

**2. Connect a board.** Create one at [moonpil.com](https://moonpil.com), press **Connect agent**, and paste the sentence it shows into a new Claude Code chat:

```
Connect to Moonpil board K7M2-QX4P
```

**3. Draw, then ask.** Wrap the part you want to talk about in a region and mention it by name:

```
Circle in red what I should fix in #1
```

```
Read the method section of this paper and draw it as a diagram in #all
```

> [!NOTE]
> Moonpil is tested with Claude Code. Other agents that support remote MCP servers over HTTP may work, but they haven't been tested yet. The agent has to run on your own computer: moonpil.com blocks automated requests from cloud servers.

## MCP tools

| Tool | What it does |
|---|---|
| `connect_board` | Connects the chat to a board, using the code you give it |
| `list_regions` | Lists the named regions on the board |
| `read_region` | Returns a region as an image, with a list of the elements in it |
| `drawing_guide` | Explains layout, sizes and colors; the agent reads it once before drawing |
| `draw_shapes` | Draws shapes, arrows and text |
| `draw_diagram` | Draws a diagram from Mermaid text |
| `edit_elements` | Changes or deletes elements that are already on the board |

## Good to know

Moonpil is in beta.

- **Boards are temporary.** A board is deleted 24 hours after it was last used. To keep it, choose **Save to...** in the menu, and bring it back later with **Open**.
- **The address is the key.** There is no login, so anyone who has a board's address can open and edit it.
- **Capacity is shared.** moonpil.com runs on a free plan with a daily limit. On a day when the limit runs out, the board tells you so.
- **Boards have a size limit:** 25 MB in total, 100 images and 30 regions.
- **Usage is counted as numbers only.** Moonpil counts how many boards were made each day, and how many of them an agent connected to, read and drew on. It keeps no board contents, addresses or visitor details.

## Roadmap

These are planned, with no dates yet:

- A pen that keeps small handwriting readable
- Rough shapes that turn into clean ones, and handwriting that turns into text
- PDFs you can write on
- Boards that last longer than 24 hours
- Boards shared by several people

## Development

You need Node.js and npm. You don't need a Cloudflare account.

```sh
git clone https://github.com/skier-song9/Moonpil.git
cd Moonpil
npm install
npm run dev
```

Open `http://127.0.0.1:8788`. The board, the server and the MCP endpoint (`/mcp`) all run on your computer, and nothing goes to moonpil.com.

| Folder | What is in it |
|---|---|
| `src/` | The board: React and [Excalidraw](https://github.com/excalidraw/excalidraw) |
| `worker/` | The server: a Cloudflare Worker, one Durable Object per board, and the MCP server |
| `checks/` | Scripts that test the board and the MCP tools from end to end |

## Contributing

Bug reports and ideas are welcome in [Issues](https://github.com/skier-song9/Moonpil/issues). The terms for outside contributions aren't settled yet, so please open an issue before you start on a large change.

[CONTRIBUTING.md](CONTRIBUTING.md) covers how to test a change on your computer, including with a real agent. The product plan is in [PRD.md](PRD.md) and the colors and logo are in [DESIGN.md](DESIGN.md). These documents are in Korean for now.

## License

Copyright (C) 2026 Paul Song

Moonpil is released under the [GNU Affero General Public License v3.0](LICENSE) (AGPL-3.0-only). You may use, change and share it, and charge for it. If you distribute a changed version or run one as a network service, you must offer its full source to the people who receive or use it, under the same license, and keep the copyright notices.

- **The name and the artwork are not included.** The names "Moonpil" and "문필", the mascot MoonO and the logo files (`brand/`, `public/logo.png`, `public/favicon.png`, `public/apple-touch-icon.png`) are not covered by this license. Please use your own name and artwork for a changed version.
- **Third-party work keeps its own license.** That includes Excalidraw (MIT), the built-in shape libraries and the fonts. See [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).

## Acknowledgements

The canvas is [Excalidraw](https://github.com/excalidraw/excalidraw), and the built-in shapes come from the [Excalidraw libraries](https://github.com/excalidraw/excalidraw-libraries). Moonpil is a separate project and is not affiliated with Excalidraw.
