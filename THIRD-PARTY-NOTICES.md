# 가져다 쓴 것 (Third-party notices)

Moonpil의 코드는 AGPL-3.0-only로 공개한다(`LICENSE`). 아래는 Moonpil이 가져다 쓰는 다른 사람의 것이고, 저마다 자기 라이선스를 그대로 따른다.

## Excalidraw

- `@excalidraw/excalidraw` 0.18.1: MIT, Copyright (c) 2020 Excalidraw. <https://github.com/excalidraw/excalidraw>
- `@excalidraw/mermaid-to-excalidraw` 2.2.2: MIT, Copyright (c) 2023 Excalidraw. <https://github.com/excalidraw/mermaid-to-excalidraw>

Moonpil의 캔버스는 Excalidraw다. Moonpil은 빌드할 때 이 패키지의 코드 몇 곳(색, 화면 문구)을 바꿔서 내보낸다(`vite.config.ts`). 바꾼 뒤에도 Excalidraw의 코드는 MIT이고, 아래 글이 그 조건이다.

```
MIT License

Copyright (c) 2020 Excalidraw
Copyright (c) 2023 Excalidraw (mermaid-to-excalidraw)

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## 기본 도형 묶음

`public/libraries/`의 `.excalidrawlib` 파일은 Excalidraw의 공개 라이브러리 저장소에서 가져왔다. 저장소의 라이선스는 MIT(Copyright (c) 2020 Excalidraw)이고 글은 위와 같다. <https://github.com/excalidraw/excalidraw-libraries>

| 파일 | 원래 이름 | 만든 사람 |
|---|---|---|
| `algorithms-and-data-structures-arrays-matrices-trees` | Algorithms and Data Structures (Arrays, Matrices, Trees ...) | intradeus |
| `basic-ux-wireframing-elements` | Basic UX/wireframing elements | gabi.macakova |
| `decision-flow-control` | Decision flow control | James Wiens |
| `drwnio` | Software Logos | drwnio.polyrand.net |
| `icons` | Icons | xxxDeveloper |
| `software-architecture` | Software Architecture | Youri Tjang |
| `stick-figures` | Stick Figures | Youri Tjang |
| `systems-design-components` | Systems Design Components | Arach Tchoupani |

묶음 안의 다른 제품 이름과 로고는 각 주인의 상표다.

## 글꼴

글꼴은 저장소에 넣지 않는다. 빌드할 때 Excalidraw 패키지에 든 것을 `public/fonts/`로 복사해 그대로 내려준다(Assistant, Cascadia, ComicShanns, Excalifont, Liberation, Lilita, Nunito, Virgil, Xiaolai). 글꼴은 저마다 원래의 라이선스를 따른다. 패키지에 글꼴의 라이선스 파일이 함께 들어 있지 않아서 여기에 글을 싣지 못했다.

## 그 밖의 npm 패키지

화면에 함께 묶이는 나머지 패키지(React 등)의 라이선스 글은 빌드할 때 `scripts/third-party-licenses.mjs`가 모아서 `/third-party-licenses.txt`로 내려준다. 이 파일의 앞부분은 지금 읽고 있는 문서다.
