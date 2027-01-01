// 준비: .tools/restic, .tools/litestream. 외부 계정 대신 이 컴퓨터의 폴더를 저장소로 쓴다.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync, spawn } from "node:child_process";
import { setTimeout as wait } from "node:timers/promises";
import { db, DIR, newId, para, person } from "../helpers.ts";
import { DATA_DIR, DB_PATH, FILES_DIR, open } from "../../src/server/db.ts";
import { backupStatus, external, snapshot } from "../../src/server/backup.ts";

const a = await person("w"), w = await a.post("/works", { title: "외부 백업" }), U = `/works/${w.id}/episodes/${w.episodeId}`;
await a.put(U, { version: 1, doc: para("암호화해서 보낼 글") });
fs.mkdirSync(path.join(FILES_DIR, w.id), { recursive: true }); fs.writeFileSync(path.join(FILES_DIR, w.id, "a.png"), "그림 내용");
db().prepare("INSERT INTO assets(id,work_id,storage_path,mime_type,byte_size,sha256,created_at) VALUES(?,?,?,'image/png',1,'x',1)").run(newId(), w.id, `${w.id}/a.png`);

test("F-OPS-2 restic 암호화 백업에서 꺼내 빈 폴더에 복원한다", async () => {
  const repo = path.join(DIR, "repo"); process.env.RESTIC_BIN = path.resolve(".tools/restic"); assert.equal(await external(), false, "저장소를 정하지 않으면 하지 않는다");
  process.env.RESTIC_REPOSITORY = repo; process.env.RESTIC_PASSWORD = "repo-password"; const env = { ...process.env };
  await snapshot(); await assert.rejects(external()); assert.equal(backupStatus().external?.ok, false, "실패가 기록된다");
  execFileSync(process.env.RESTIC_BIN, ["init", "-q"], { env }); assert.equal(await external(), true); assert.equal(backupStatus().external?.ok, true);
  const raw = fs.readdirSync(repo, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => fs.readFileSync(path.join(f.parentPath, f.name))); assert.ok(!raw.some((b) => b.includes("암호화해서 보낼 글") || b.includes("그림 내용")));
  const out = path.join(DIR, "out"); execFileSync(process.env.RESTIC_BIN, ["restore", "latest", "--target", out, "-q"], { env });
  const all = fs.readdirSync(out, { recursive: true }) as string[], snap = path.join(out, all.find((f) => /day-.*\.db$/.test(f))!), files = path.join(out, all.find((f) => /data\/files$/.test(f))!);
  assert.match(execFileSync("node", ["scripts/restore.ts", snap, files], { env: { ...env, DATA_DIR: path.join(DIR, "new") }, encoding: "utf8" }), /작품 1개, 회차 1개\n$/);
});
test("F-OPS-2 Litestream이 저장 직후의 변경까지 복제한다", async () => {
  const to = path.join(DIR, "replica"), env = { ...process.env, DATA_DIR, LITESTREAM_REPLICA_URL: `file://${to}` };
  const p = spawn(path.resolve(".tools/litestream"), ["replicate", "-config", "deploy/litestream.yml"], { env, stdio: "ignore" });
  try { await wait(2500); await a.put(U, { version: 2, doc: para("마지막에 쓴 글") }); await wait(3000); } finally { p.kill("SIGKILL"); }
  const back = path.join(DIR, "back.db"); execFileSync(path.resolve(".tools/litestream"), ["restore", "-o", back, `file://${to}`], { env, stdio: "ignore" });
  const d = open(back); assert.equal(d.prepare("SELECT content_text FROM episodes").pluck().get(), "마지막에 쓴 글"); d.close(); assert.ok(fs.existsSync(DB_PATH));
});
