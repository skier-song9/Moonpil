// 가져다 쓴 것들의 라이선스 글을 한 파일로 모아 public/third-party-licenses.txt에 쓴다.
// MIT 같은 라이선스는 "저작권 표시와 허가문을 복사본에 함께 둘 것"을 조건으로 건다. 빌드한 화면 코드에는
// 주석이 남지 않으므로, 이 파일을 화면과 함께 내려준다 (/third-party-licenses.txt).
//
// 앞부분은 THIRD-PARTY-NOTICES.md 그대로다. 그 뒤에 package-lock.json에서 개발용이 아닌 패키지를 골라
// 각 패키지에 든 라이선스 파일을 붙인다. 화면에 실제로 묶이는 것보다 넉넉하게 잡는다.
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const to = "public/third-party-licenses.txt";
const LICENSE_FILE = /^(licen[sc]e|copying|notice)/i;
const line = "=".repeat(78);

const lock = JSON.parse(readFileSync("package-lock.json", "utf8"));
const parts = [readFileSync("THIRD-PARTY-NOTICES.md", "utf8").trimEnd(), "", line, "npm packages", line];
let count = 0;
for (const [path, entry] of Object.entries(lock.packages).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
  if (!path || entry.dev) continue;
  const manifest = join(path, "package.json");
  if (!existsSync(manifest)) continue; // 이 컴퓨터에는 깔리지 않은 선택 패키지
  const { name, version, license } = JSON.parse(readFileSync(manifest, "utf8"));
  const declared = typeof license === "string" ? license : "package.json에 적혀 있지 않음";
  parts.push("", `${name}@${version} (${declared})`, "-".repeat(78));
  const files = readdirSync(path).filter((file) => LICENSE_FILE.test(file)).sort();
  if (files.length === 0) parts.push("(패키지에 라이선스 파일이 들어 있지 않다.)");
  for (const file of files) parts.push(readFileSync(join(path, file), "utf8").trimEnd());
  count += 1;
}
if (count === 0) {
  console.error("라이선스를 모을 패키지를 찾지 못했다. npm install을 먼저 한다.");
  process.exit(1);
}
writeFileSync(to, `${parts.join("\n")}\n`);
console.log(`라이선스 모음: 패키지 ${count}개 → ${to}`);
