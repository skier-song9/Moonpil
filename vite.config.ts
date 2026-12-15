import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

/** [찾을 글자, 바꿀 글자, 나와야 하는 횟수] */
type Replacement = [find: string, replace: string, count: number];

/**
 * Excalidraw는 화면의 색 대부분을 CSS 변수로 정하지만(src/theme.css에서 바꾼다),
 * 캔버스에 직접 그리는 몇 가지는 코드에 색을 적어 두었다. 그 색을 빌드할 때 Moonpil의 초록으로 바꾼다.
 *
 * 횟수가 다르면 빌드를 멈춘다.
 * Excalidraw 버전을 올려서 코드가 달라졌을 때, 조용히 파란색이 되돌아오는 일을 막기 위해서다.
 */
const CANVAS_COLORS: Replacement[] = [
  // 선택 테두리 색을 못 읽었을 때의 기본값
  ['"--color-selection")||"#6965db"', '"--color-selection")||"#388e3c"', 1],
  // 다른 요소에 붙이거나 영역에 넣을 때 대상에 뜨는 테두리 (green-700)
  ["rgb(0,118,255)", "rgb(56,142,60)", 2],
  // 선과 화살표의 꺾이는 점: 테두리(green-800), 고른 점(green-500), 겹친 점(green-300), 마우스를 올린 점
  ['strokeStyle="#5e5ad8"', 'strokeStyle="#2e7d32"', 1],
  ["rgba(134, 131, 226, 0.9)", "rgba(76, 175, 80, 0.9)", 1],
  ["rgba(177, 151, 252, 0.7)", "rgba(129, 199, 132, 0.7)", 1],
  ["rgba(105, 101, 219, 0.4)", "rgba(46, 125, 50, 0.4)", 1],
  // 영역(프레임) 안쪽에 아주 옅게 까는 색 (green-900, 4%)
  ["rgba(0, 0, 200, 0.04)", "rgba(27, 94, 32, 0.04)", 2],
  // 링크가 걸린 요소 옆에 뜨는 아이콘 (green-800)
  ['stroke="#1971c2"', 'stroke="#2e7d32"', 2],
];

/**
 * Excalidraw의 화면 문구 가운데 "Excalidraw"라는 이름이 사용자에게 보이는 것. 문구를 바꿔 끼우는 설정이 없어서,
 * 색과 같은 방법으로 빌드할 때 Moonpil로 바꾼다. Moonpil의 화면에 나오지 않는 문구(Excalidraw+로 내보내기, 실시간 협업,
 * 이미지에 넣는 "Made with Excalidraw" 등)와 Moonpil이 지원하지 않는 언어의 문구는 두었다.
 * 한국어 문구는 Excalidraw의 파일에 \uXXXX로 적혀 있어서 그 모양대로 찾는다.
 */
const UI_NAMES: Replacement[] = [
  // 라이브러리 패널에서, 받아 온 도형 묶음 위에 붙는 제목 (영어, 한국어 "Excalidraw 라이브러리")
  ['excalidrawLib:"Excalidraw Library"', 'excalidrawLib:"Moonpil Library"', 1],
  [
    'excalidrawLib:"Excalidraw \\uB77C\\uC774\\uBE0C\\uB7EC\\uB9AC"',
    'excalidrawLib:"Moonpil \\uB77C\\uC774\\uBE0C\\uB7EC\\uB9AC"',
    1,
  ],
  // Mermaid로 다이어그램을 넣는 기능의 이름: 도구 메뉴의 항목과 창의 제목 (한국어는 이름 없이 번역되어 있다)
  ['mermaidToExcalidraw:"Mermaid to Excalidraw"', 'mermaidToExcalidraw:"Mermaid to Moonpil"', 1],
  ['title:"Mermaid to Excalidraw"', 'title:"Mermaid to Moonpil"', 1],
  // 그 창의 설명: "다른 형식들은 Excalidraw에서는 이미지로 표시됩니다." (영어, 한국어)
  ["rendered as image in Excalidraw.", "rendered as image in Moonpil.", 1],
  [
    "Excalidraw\\uC5D0\\uC11C\\uB294 \\uC774\\uBBF8\\uC9C0\\uB85C",
    "Moonpil\\uC5D0\\uC11C\\uB294 \\uC774\\uBBF8\\uC9C0\\uB85C",
    1,
  ],
  // 파일을 저장하거나 고르는 창에서 파일 종류로 나오는 이름. 브라우저가 띄우는 창이라 Chrome 계열에서만 보인다.
  // 보드 파일(저장, Cmd+O로 열기)과 라이브러리 파일(내보내기, 불러오기)이다.
  ['description:"Excalidraw file"', 'description:"Moonpil file"', 1],
  ['description:"Excalidraw files"', 'description:"Moonpil files"', 1],
  ['description:"Excalidraw library file"', 'description:"Moonpil library file"', 1],
  ['description:"Excalidraw library files"', 'description:"Moonpil library files"', 1],
];

/**
 * 문제를 알리는 링크. Excalidraw의 이슈가 아니라 Moonpil의 이슈 작성 화면으로 보낸다.
 * 도움말 창의 "문제 제보하기"와, 브라우저(Brave)가 글자 크기 재기를 막았을 때 뜨는 오류 창의 링크다.
 */
const NEW_ISSUE = "https://github.com/skier-song9/Moonpil/issues/new";
const ISSUE_LINKS: Replacement[] = [
  ['href:"https://github.com/excalidraw/excalidraw/issues"', `href:"${NEW_ISSUE}"`, 1],
  ['href:"https://github.com/excalidraw/excalidraw/issues/new"', `href:"${NEW_ISSUE}"`, 1],
];

/** Excalidraw의 코드에서 글자를 찾아 바꾸는 플러그인. 나온 횟수가 다르면 `problem`과 함께 빌드를 멈춘다. */
function replaceInExcalidraw(name: string, replacements: Replacement[], problem: string): Plugin {
  // 감시 모드에서는 바뀌지 않은 파일을 다시 넘겨주지 않으므로 파일별로 세어 둔다.
  const perFile = new Map<string, number[]>();
  return {
    name,
    enforce: "pre",
    transform(code, id) {
      if (!/@excalidraw[\\/]excalidraw[\\/]dist[\\/].*\.js/.test(id)) return null;
      let out = code;
      const counts = replacements.map(([find, replace]) => {
        const parts = out.split(find);
        out = parts.join(replace);
        return parts.length - 1;
      });
      perFile.set(id, counts);
      return out === code ? null : { code: out, map: null };
    },
    buildEnd(error) {
      if (error) return;
      const problems = replacements.flatMap(([find, , expected], index) => {
        let found = 0;
        for (const counts of perFile.values()) found += counts[index];
        return found === expected ? [] : [`"${find}": ${expected}번 나와야 하는데 ${found}번 나왔다`];
      });
      if (problems.length > 0) this.error(`${problem}\n  ${problems.join("\n  ")}`);
    },
  };
}

function moonpilCanvasColors(): Plugin {
  return replaceInExcalidraw(
    "moonpil-canvas-colors",
    CANVAS_COLORS,
    "Excalidraw의 캔버스 색을 바꾸지 못했다. Excalidraw 버전이 바뀌었다면 vite.config.ts의 CANVAS_COLORS를 고친다.",
  );
}

function moonpilUiNames(): Plugin {
  return replaceInExcalidraw(
    "moonpil-ui-names",
    UI_NAMES,
    "Excalidraw의 화면 문구에서 이름을 바꾸지 못했다. Excalidraw 버전이 바뀌었다면 vite.config.ts의 UI_NAMES를 고친다.",
  );
}

function moonpilIssueLinks(): Plugin {
  return replaceInExcalidraw(
    "moonpil-issue-links",
    ISSUE_LINKS,
    "Excalidraw의 문제 제보 링크를 바꾸지 못했다. Excalidraw 버전이 바뀌었다면 vite.config.ts의 ISSUE_LINKS를 고친다.",
  );
}

/**
 * 처음부터 가지고 시작하는 도형 묶음의 목록. public/libraries 폴더에 있는 .excalidrawlib 파일이 전부다.
 * 파일을 넣거나 빼면 목록이 따라 바뀐다. 화면에서는 `virtual:moonpil-libraries`로 읽는다 (src/library.ts).
 * hash는 파일 내용이 바뀌었는지 알아보는 데 쓴다.
 * 큰 파일부터 적는다. 라이브러리 패널은 나중에 넣은 것을 위에 보여 주므로,
 * 도형이 수백 개인 아이콘 묶음이 아래로 가고 작은 묶음이 위에 온다.
 */
function moonpilLibraries(): Plugin {
  const id = "virtual:moonpil-libraries";
  const folder = join(__dirname, "public", "libraries");
  return {
    name: "moonpil-libraries",
    resolveId(source) {
      return source === id ? `\0${id}` : null;
    },
    load(loaded) {
      if (loaded !== `\0${id}`) return null;
      const names = existsSync(folder) ? readdirSync(folder).filter((name) => name.endsWith(".excalidrawlib")) : [];
      const libraries = names
        .map((file) => {
          const content = readFileSync(join(folder, file));
          return { file, size: content.length, hash: createHash("sha256").update(content).digest("hex").slice(0, 12) };
        })
        .sort((a, b) => b.size - a.size);
      return `export default ${JSON.stringify(libraries)};`;
    },
  };
}

export default defineConfig({
  plugins: [moonpilCanvasColors(), moonpilUiNames(), moonpilIssueLinks(), moonpilLibraries(), react()],
  define: {
    "process.env.IS_PREACT": JSON.stringify("false"),
  },
  build: {
    outDir: "dist",
    chunkSizeWarningLimit: 4000,
  },
});
