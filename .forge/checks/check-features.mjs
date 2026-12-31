// 기획 문서의 기능 ID마다 통과한 시험이 있는지, 시험 실행 결과 파일로 확인한다.
import fs from "node:fs";
import path from "node:path";
const doc = fs.readdirSync("docs").find((f) => f.startsWith("01")), ids = [...new Set(fs.readFileSync(`docs/${doc}`, "utf8").match(/\bF-[A-Z]+-\d+\b/g))];
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
const newest = Math.max(...["src", "migrations"].flatMap(walk).map((f) => fs.statSync(f).mtimeMs)), bad = [], rows = [];
for (const kind of ["unit", "e2e"]) {
  const f = `test-results/${kind}.jsonl`;
  if (!fs.existsSync(f)) { bad.push(`${f} 없음`); continue; }
  if (fs.statSync(f).mtimeMs < newest) bad.push(`${f}이 마지막 코드 수정보다 오래됨`);
  rows.push(...fs.readFileSync(f, "utf8").trim().split("\n").map((l) => ({ ...JSON.parse(l), kind })));
}
for (const r of rows) if (!r.ok || r.skip) bad.push(`통과하지 못한 시험: ${r.name}`);
const has = (id, kind) => rows.some((r) => r.ok && !r.skip && (!kind || r.kind === kind) && r.name.split(/[^A-Z0-9-]+/).includes(id));
const none = ids.filter((id) => !has(id)); if (ids.length !== 55) bad.push(`기능 ID가 55개가 아니라 ${ids.length}개`); if (none.length) bad.push(`시험이 없는 기능: ${none.join(", ")}`);
console.log(`기능 ${ids.length}개 중 통과한 시험이 있는 기능 ${ids.length - none.length}개, 브라우저 시험까지 있는 기능 ${ids.filter((id) => has(id, "e2e")).length}개`);
console.log(`단위 시험에만 있는 기능: ${ids.filter((id) => !has(id, "e2e")).join(", ") || "없음"}`);
if (bad.length) { console.error(bad.join("\n")); process.exit(1); }
