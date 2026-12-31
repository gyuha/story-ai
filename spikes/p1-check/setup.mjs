// DB를 새로 만든다. 계정 테이블은 Better Auth, 나머지는 기획 문서의 SQL을 그대로 쓴다.
import Database from "better-sqlite3"; import fs from "node:fs";
import { betterAuth } from "better-auth"; import { getMigrations } from "better-auth/db/migration"; import { passkey } from "@better-auth/passkey";
const file = process.env.DB_PATH ?? "data/app.db"; fs.mkdirSync("data", { recursive: true });
for (const s of ["", "-wal", "-shm"]) fs.rmSync(file + s, { force: true });
const db = new Database(file); db.pragma("journal_mode=WAL"); db.pragma("foreign_keys=ON");
const f = (type, d) => ({ type, defaultValue: d, input: false });
const m = await getMigrations(betterAuth({ database: db, telemetry: { enabled: false }, secret: "x".repeat(32), baseURL: "http://localhost:4310", emailAndPassword: { enabled: true },
  user: { modelName: "users", additionalFields: { role: f("string", "member"), status: f("string", "active"), monthlyLimitMicros: f("number", 0) } }, plugins: [passkey()] }).options);
await m.runMigrations();
let sql = [...fs.readFileSync("../../docs/04-data-model.md", "utf8").matchAll(/```sql\n([\s\S]*?)```/g)].map((x) => x[1]).join("\n");
for (const t of ["users", "passkeys", "sessions"]) sql = sql.replace(new RegExp(`CREATE TABLE ${t} \\([\\s\\S]*?\\) STRICT;\\n(CREATE (UNIQUE )?INDEX [^\\n]*\\n)?`), "");
db.exec(sql); db.exec("CREATE UNIQUE INDEX one_owner ON users(role) WHERE role='owner'");
const now = new Date().toISOString(), t = Date.now(), empty = JSON.stringify({ type: "doc", content: [{ type: "paragraph" }] });
db.prepare("INSERT INTO users(id,name,email,emailVerified,createdAt,updatedAt,role,status,monthlyLimitMicros) VALUES('u1','소유자','owner@example.test',0,?,?,'owner','active',0)").run(now, now);
db.exec(`INSERT INTO works(id,owner_id,title,created_at,updated_at) VALUES('w1','u1','검은 용의 필경사',${t},${t}),('w2','u1','다른 작품',${t},${t});
INSERT INTO volumes(id,work_id,position,title) VALUES('v1','w1',1,'1권'),('v2','w2',1,'1권');`);
db.prepare("INSERT INTO episodes(id,work_id,volume_id,position,title,content_json,content_text,created_at,updated_at) VALUES('edit','w1','v1',1,'12화',?,'',?,?)").run(empty, t, t);
console.log(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'search_index_%'").pluck().all().join(" ")); db.close();
