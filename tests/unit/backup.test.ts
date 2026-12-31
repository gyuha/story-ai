import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { db, DIR, newId, para, person } from "../helpers.ts";
import { FILES_DIR } from "../../src/server/db.ts";
import { backupStatus, BACKUP_DIR, snapshot } from "../../src/server/backup.ts";

const a = await person("w"), w = await a.post("/works", { title: "백업할 작품" });
await a.put(`/works/${w.id}/episodes/${w.episodeId}`, { version: 1, doc: para("백업에 있어야 할 글") });
const asset = (p: string, write: boolean) => { db().prepare("INSERT INTO assets(id,work_id,storage_path,mime_type,byte_size,sha256,created_at) VALUES(?,?,?,'image/png',1,'x',1)").run(newId(), w.id, p); if (write) { fs.mkdirSync(path.join(FILES_DIR, w.id), { recursive: true }); fs.writeFileSync(path.join(FILES_DIR, p), "그림"); } };
asset(`${w.id}/a.png`, true); asset(`${w.id}/lost.png`, false);

test("F-OPS-2 빈 폴더에 복원해 원고를 열고, 빠진 파일을 알려 준다", async () => {
  const file = await snapshot(); assert.equal(backupStatus().db?.ok, true); assert.ok(!fs.readdirSync(BACKUP_DIR).some((f) => f.includes("writing")));
  const to = path.join(DIR, "restored"), env = { ...process.env, DATA_DIR: to };
  const out = execFileSync("node", ["scripts/restore.ts", file, FILES_DIR], { env, encoding: "utf8" });
  assert.match(out, /작품 1개, 회차 1개/); assert.match(out, /찾지 못한 파일 1개:\n.*lost\.png/); assert.equal(fs.readFileSync(path.join(to, "files", w.id, "a.png"), "utf8"), "그림");
  // 복원한 폴더로 새 프로세스를 띄워 실제로 로그인하고 원고를 연다.
  const code = `import { handle } from "./src/server/api.ts"; const O=process.env.APP_ORIGIN, h={origin:O,"content-type":"application/json"};
    const l=await handle(new Request(O+"/api/auth/sign-in/email",{method:"POST",headers:h,body:JSON.stringify({email:"w@example.test",password:"correct-horse-battery"})}));
    const r=await handle(new Request(O+"/api/works/${w.id}/episodes/${w.episodeId}",{headers:{cookie:l.headers.getSetCookie().map(c=>c.split(";")[0]).join("; ")}})); console.log(JSON.stringify(await r.json()));`;
  assert.match(execFileSync("node", ["--input-type=module", "-e", code], { env, encoding: "utf8" }), /백업에 있어야 할 글/);
  const again = spawnSync("node", ["scripts/restore.ts", file], { env, encoding: "utf8" }); assert.equal(again.status, 1); assert.match(again.stderr, /이미 DB가 있습니다/);
});
test("F-OPS-2 손상된 사본은 복원하지 않고, 보관 개수를 지킨다", async () => {
  const bad = path.join(DIR, "bad.db"), good = await snapshot(), b = fs.readFileSync(good); b.fill(0x41, 8192, 40000); fs.writeFileSync(bad, b);
  assert.equal(spawnSync("node", ["scripts/restore.ts", bad], { env: { ...process.env, DATA_DIR: path.join(DIR, "r2") } }).status, 1); assert.ok(!fs.existsSync(path.join(DIR, "r2", "app.db")));
  const start = Date.UTC(2026, 0, 1); for (let i = 0; i < 20; i++) await snapshot(start + i * 31 * 864e5);
  const f = fs.readdirSync(BACKUP_DIR); assert.equal(f.filter((x) => x.startsWith("day-")).length, 14); assert.equal(f.filter((x) => x.startsWith("month-")).length, 12);
});
