// 사용: node scripts/test.ts unit|e2e|perf|epub|ops [파일 이름 일부]
import { spawnSync } from "node:child_process";
import fs from "node:fs";
const [kind = "unit", only = ""] = process.argv.slice(2);
const files = fs.readdirSync(`tests/${kind}`).filter((f) => f.endsWith(".test.ts") && f.includes(only)).map((f) => `tests/${kind}/${f}`);
if (!files.length) { console.error("시험 파일이 없습니다."); process.exit(1); }
fs.mkdirSync("test-results", { recursive: true });
const out = `test-results/${kind}${only ? "-part" : ""}.jsonl`;
if ((kind === "e2e" || kind === "perf") && !process.env.NO_BUILD) {
  const b = spawnSync("npx", ["next", "build"], { stdio: ["ignore", "ignore", "inherit"], env: { ...process.env, NEXT_DIST_DIR: ".next" } });
  if (b.status) process.exit(1);
}
const r = spawnSync("node", ["--test", `--test-concurrency=${kind === "unit" ? 6 : kind === "e2e" ? 3 : 1}`,
 "--test-reporter=spec", "--test-reporter-destination=stdout",
  "--test-reporter=./scripts/reporter.mjs", `--test-reporter-destination=${out}`, ...files], { stdio: "inherit" });
const rows = fs.readFileSync(out, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l) as { ok: boolean; skip: boolean });
const skipped = rows.filter((x) => x.skip).length;
if (skipped) console.error(`건너뛴 시험 ${skipped}개`);
process.exit(r.status || (skipped || !rows.length ? 1 : 0));
