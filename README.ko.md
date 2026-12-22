<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="brand/logo-dark.png">
  <img src="public/logo.png" alt="빨간 펜과 펜촉을 든 초록 문어, Moonpil의 마스코트 문오" width="220">
</picture>

# 문필 Moonpil

**AI 에이전트와 함께 쓰는 손그림 보드.**<br>
펜으로 그리면 에이전트가 읽고, 같은 보드에 그려서 답합니다.

[![라이선스: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-2E7D32)](LICENSE)
[![MCP 서버](https://img.shields.io/badge/MCP-server-2E7D32)](#mcp-도구)
[![Excalidraw 기반](https://img.shields.io/badge/built%20on-Excalidraw-2E7D32)](https://github.com/excalidraw/excalidraw)

[English](README.md) · **한국어**

[**보드 열기**](https://moonpil.com) · [시작하기](#시작하기) · [문제 제보하기](https://github.com/skier-song9/Moonpil/issues/new)

</div>

![Moonpil 보드. 검은색으로 클라이언트, API, DB를 잇는 그림과 "사람이 몰리면 느리다... 왜?"라는 메모가 있고, 에이전트가 빨간색으로 DB에 동그라미를 치고 "요청마다 DB를 읽습니다. 여기에 캐시를 두세요."라고 적었다.](docs/images/board-ko.png)

<p align="center"><sub>검은색은 내가 그린 것, 빨간색은 에이전트가 MCP로 그린 것입니다.</sub></p>

## 왜 Moonpil인가

글로 쓰는 것보다 그리는 편이 빠른 생각이 있습니다. 그런데 터미널의 에이전트는 내 그림을 보지 못하고, 스크린샷은 한쪽으로만 전해집니다.

Moonpil에서는 나와 에이전트가 같은 보드를 씁니다. iPad에서 손으로 쓰고, 에이전트는 노트북에서 돌려도 됩니다. 대화에서 `#1`처럼 보드의 한 부분을 부르면 에이전트가 그곳을 봅니다. 에이전트가 그린 것은 내 보드에 바로 나타나고, 옮기거나 고칠 수 있는 도형으로 남습니다.

## 할 수 있는 것

- **계정이 필요 없습니다.** [moonpil.com](https://moonpil.com)을 열고 버튼 하나만 누르면 그릴 수 있습니다.
- **기기가 달라도 이어집니다.** 8자리 코드로 연결하므로, 보드와 에이전트가 같은 기기에 있지 않아도 됩니다.
- **영역으로 가리킵니다.** 보드의 원하는 부분을 영역으로 감싸고 `#이름`으로 부릅니다. `#all`은 보드 전체입니다.
- **에이전트도 그립니다.** 동그라미를 치고, 메모를 쓰고, 상자를 화살표로 잇고, 이미 있는 것을 고치거나 지웁니다.
- **Mermaid로 다이어그램을 그립니다.** 순서도, 시퀀스, 클래스, 상태, ER 다이어그램이 고칠 수 있는 도형이 됩니다.
- **이미지와 도형 묶음을 씁니다.** 가진 이미지를 올리고, 기본 도형을 쓰거나 Excalidraw의 공개 라이브러리에서 더 가져옵니다.
- **파일로 저장합니다.** 보드를 내려받아 두었다가 나중에 새 보드에서 다시 엽니다.
- **한국어와 영어**, 밝은 테마와 어두운 테마가 있습니다.

## 시작하기

컴퓨터에 [Claude Code](https://claude.com/claude-code)가 있으면 됩니다. 따로 설치할 것은 없습니다.

**1. Claude Code에 Moonpil을 등록합니다.** 처음 한 번만 하면 됩니다.

```sh
claude mcp add --scope user --transport http moonpil https://moonpil.com/mcp
```

**2. 보드를 연결합니다.** [moonpil.com](https://moonpil.com)에서 보드를 만들고 **에이전트 연결**을 누른 뒤, 나오는 문장을 새 Claude Code 대화에 붙여넣습니다.

```
Moonpil 보드 K7M2-QX4P에 연결해줘
```

**3. 그리고 나서 말합니다.** 이야기할 부분을 영역으로 감싸고 이름으로 부릅니다.

```
#1에서 고칠 곳을 빨간 원으로 표시해줘
```

```
이 논문의 method 부분을 읽고 #all에 다이어그램으로 그려줘
```

> [!NOTE]
> Claude Code에서 확인했습니다. HTTP 방식의 원격 MCP 서버를 지원하는 다른 에이전트에서도 될 수 있지만 아직 확인하지 않았습니다. 에이전트는 자기 컴퓨터에서 돌려야 합니다. moonpil.com은 클라우드 서버에서 오는 자동 요청을 막습니다.

## MCP 도구

| 도구 | 하는 일 |
|---|---|
| `connect_board` | 받은 코드로 대화를 보드에 연결합니다 |
| `list_regions` | 보드에 있는 영역의 이름을 봅니다 |
| `read_region` | 영역을 이미지와 요소 목록으로 받습니다 |
| `drawing_guide` | 배치, 크기, 색을 알려 줍니다. 에이전트가 그리기 전에 한 번 읽습니다 |
| `draw_shapes` | 도형, 화살표, 글자를 그립니다 |
| `draw_diagram` | Mermaid 글로 다이어그램을 그립니다 |
| `edit_elements` | 보드에 있는 요소를 고치거나 지웁니다 |

## 알아 둘 것

Moonpil은 아직 베타입니다.

- **보드는 잠깐 쓰는 것입니다.** 마지막으로 쓴 뒤 24시간이 지나면 지워집니다. 남겨 두려면 메뉴의 **다른 이름으로 저장...** 으로 저장하고, 나중에 **열기**로 되살립니다.
- **주소가 곧 열쇠입니다.** 로그인이 없으므로, 보드의 주소를 아는 사람은 누구나 열고 고칠 수 있습니다.
- **한도를 함께 씁니다.** moonpil.com은 하루 한도가 있는 무료 플랜에서 돕니다. 한도를 다 쓴 날에는 보드가 알려 줍니다.
- **보드의 크기에 한도가 있습니다.** 전체 25 MB, 이미지 100장, 영역 30개입니다.
- **쓰임은 숫자로만 셉니다.** 하루에 만들어진 보드가 몇 개인지, 그 가운데 에이전트가 연결되고 읽고 그린 보드가 몇 개인지를 셉니다. 보드의 내용과 주소, 접속한 곳은 남기지 않습니다.

## 앞으로 할 것

계획이고, 날짜는 정하지 않았습니다.

- 작게 써도 글씨가 뭉개지지 않는 펜
- 대강 그린 도형을 반듯하게, 손글씨를 텍스트로 바꾸기
- PDF를 올리고 그 위에 필기하기
- 24시간이 지나도 남는 보드
- 여러 사람이 함께 쓰는 보드

## 개발

Node.js와 npm이 있으면 됩니다. Cloudflare 계정은 필요 없습니다.

```sh
git clone https://github.com/skier-song9/Moonpil.git
cd Moonpil
npm install
npm run dev
```

`http://127.0.0.1:8788`을 엽니다. 보드, 서버, MCP 주소(`/mcp`)가 모두 내 컴퓨터에서 돌고, moonpil.com으로는 아무것도 가지 않습니다.

| 폴더 | 들어 있는 것 |
|---|---|
| `src/` | 보드 화면. React와 [Excalidraw](https://github.com/excalidraw/excalidraw) |
| `worker/` | 서버. Cloudflare Worker, 보드마다 하나씩 뜨는 Durable Object, MCP 서버 |
| `checks/` | 보드와 MCP 도구를 처음부터 끝까지 돌려 보는 확인 스크립트 |

## 기여하기

버그 제보와 제안은 [이슈](https://github.com/skier-song9/Moonpil/issues)로 보내 주세요. 밖에서 온 기여를 받는 조건은 아직 정하지 않았습니다. 큰 변경은 시작하기 전에 이슈로 먼저 이야기해 주세요.

고친 것을 내 컴퓨터에서 확인하는 방법은 실제 에이전트로 시험하는 것까지 [CONTRIBUTING.md](CONTRIBUTING.md)에 있습니다. 제품 계획은 [PRD.md](PRD.md), 색과 로고는 [DESIGN.md](DESIGN.md)에 있습니다.

## 라이선스

Copyright (C) 2026 Paul Song

Moonpil은 [GNU Affero General Public License 3판](LICENSE)(AGPL-3.0-only)으로 공개합니다. 누구나 쓰고 고치고 나눌 수 있고, 돈을 받아도 됩니다. 고친 것을 나눠 주거나 네트워크 서비스로 돌리면, 받는 사람과 쓰는 사람에게 고친 소스 전체를 같은 라이선스로 내주고 저작권 표시를 남겨야 합니다.

- **이름과 그림은 들어가지 않습니다.** "Moonpil"과 "문필"이라는 이름, 마스코트 문오(MoonO), 로고 파일(`brand/`, `public/logo.png`, `public/favicon.png`, `public/apple-touch-icon.png`)은 이 라이선스로 풀지 않습니다. 고친 판에는 다른 이름과 그림을 써 주세요.
- **가져다 쓴 것은 저마다의 라이선스를 따릅니다.** Excalidraw(MIT), 기본 도형 묶음, 글꼴이 그렇습니다. 목록은 [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md)에 있습니다.

## 고마운 것들

캔버스는 [Excalidraw](https://github.com/excalidraw/excalidraw)이고, 기본 도형은 [Excalidraw 라이브러리](https://github.com/excalidraw/excalidraw-libraries)에서 가져왔습니다. Moonpil은 별개의 프로젝트이고 Excalidraw와 제휴 관계가 아닙니다.
