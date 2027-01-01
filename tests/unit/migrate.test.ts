import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "story-mig-"));
fs.cpSync("migrations", path.join(dir, "m"), { recursive: true });
process.env.MIGRATIONS_DIR = path.join(dir, "m"); process.env.DATA_DIR = path.join(dir, "data");
const { migrate, open } = await import("../../src/server/db.ts");
process.on("exit", () => fs.rmSync(dir, { recursive: true, force: true }));
const file = path.join(dir, "data", "app.db"), add = (n: string, sql: string) => fs.writeFileSync(path.join(dir, "m", n), sql);

test("빈 DB에 전체 스키마가 만들어지고, 두 번째 실행은 아무것도 하지 않는다", async () => {
  const r = await migrate(file);
  assert.ok(r.applied.includes("0001_init.sql")); assert.equal(r.copy, undefined);
  assert.deepEqual((await migrate(file)).applied, []);
});
test("원고가 든 DB를 바꿔도 원고, 이력, 연결이 남고 변경 전 사본이 생긴다", async () => {
  const d = open(file), t = Date.now();
  d.exec(`INSERT INTO users VALUES('u','이름','a@example.test',0,NULL,'2027','2027','owner','active',0);
    INSERT INTO works(id,owner_id,title,created_at,updated_at) VALUES('w','u','작품',${t},${t});
    INSERT INTO volumes(id,work_id,position,title) VALUES('v','w',1,'1권');
    INSERT INTO episodes(id,work_id,volume_id,position,title,content_json,content_text,created_at,updated_at) VALUES('e','w','v',1,'1화','{}','황제가 왔다',${t},${t});
    INSERT INTO episode_revisions(id,episode_id,episode_version,reason,content_json,created_at) VALUES('r','e',1,'manual','{}',${t});`);
  d.close();
  // 테이블을 다시 만드는 변경. 연쇄 삭제가 켜져 있으면 권과 회차까지 사라지는 형태다.
  add("0900_rebuild.sql", `CREATE TABLE works2 AS SELECT * FROM works; DROP TABLE works;
    CREATE TABLE works (id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, title TEXT NOT NULL, synopsis TEXT NOT NULL DEFAULT '', profile_json TEXT NOT NULL DEFAULT '{}',
      archived_at INTEGER, deleted_at INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, extra TEXT) STRICT;
    INSERT INTO works SELECT *, NULL FROM works2; DROP TABLE works2;`);
  const r = await migrate(file);
  assert.deepEqual(r.applied, ["0900_rebuild.sql"]); assert.ok(fs.existsSync(r.copy!));
  const a = open(file);
  assert.equal(a.prepare("SELECT content_text FROM episodes").pluck().get(), "황제가 왔다");
  assert.equal(a.prepare("SELECT count(*) FROM episode_revisions").pluck().get(), 1);
  assert.equal(a.prepare("SELECT title FROM search_index WHERE search_index MATCH '\"황제가\"'").pluck().get(), "1화");
  assert.deepEqual(a.pragma("foreign_key_check"), []); a.close();
});
test("중간에 실패하면 앞의 변경까지 모두 되돌린다", async () => {
  add("0901_ok.sql", "CREATE TABLE later (id TEXT) STRICT;"); add("0902_bad.sql", "CREATE TABLE broken (id 없는형식) STRICT;");
  await assert.rejects(migrate(file));
  const a = open(file);
  assert.equal(a.prepare("SELECT count(*) FROM sqlite_master WHERE name IN ('later','broken')").pluck().get(), 0);
  assert.equal(a.prepare("SELECT count(*) FROM schema_migrations WHERE name LIKE '090_\\_%' ESCAPE '\\'").pluck().get(), 1);
  assert.equal(a.prepare("SELECT content_text FROM episodes").pluck().get(), "황제가 왔다"); a.close();
  fs.rmSync(path.join(dir, "m", "0901_ok.sql"));
  add("0902_bad.sql", "PRAGMA defer_foreign_keys=ON; DELETE FROM users;"); // 연결만 끊는 변경도 막는다
  await assert.rejects(migrate(file), /연결이 끊긴/);
});
