// Excalidraw의 글꼴을 public/fonts로 복사한다. 글꼴을 외부 CDN이 아니라
// Moonpil 자신의 주소에서 내려주기 위해서다 (src/main.tsx의 EXCALIDRAW_ASSET_PATH).
import { cpSync, existsSync, rmSync } from "node:fs";

const from = "node_modules/@excalidraw/excalidraw/dist/prod/fonts";
const to = "public/fonts";

if (!existsSync(from)) {
  console.error(`글꼴 폴더가 없다: ${from}`);
  process.exit(1);
}
rmSync(to, { recursive: true, force: true });
cpSync(from, to, { recursive: true });
console.log(`글꼴 복사: ${from} → ${to}`);
