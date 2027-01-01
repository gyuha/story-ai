import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";

export const DATA_DIR = path.resolve(process.env.DATA_DIR ?? "data");
export const DB_PATH = path.join(DATA_DIR, "app.db");
export const FILES_DIR = path.join(DATA_DIR, "files");
const MIGRATIONS = path.resolve(process.env.MIGRATIONS_DIR ?? "migrations");

export type Db = Database.Database;

export function open(file: string): Db {
  const d = new Database(file);
  // FULL: 저장을 확인한 원고가 정전으로 사라지지 않게 한다.
  d.pragma("journal_mode = WAL");
  d.pragma("synchronous = FULL");
  d.pragma("foreign_keys = ON");
  d.pragma("busy_timeout = 5000");
  return d;
}

let current: Db | undefined;
/** 처음 쓸 때 연다. 빌드 중에 모듈을 읽는 것만으로 DB 파일이 생기지 않게 한다. */
export function db(): Db {
  if (current) return current;
  if (!fs.existsSync(DB_PATH)) throw new Error("DB가 없습니다. 먼저 `npm run migrate`를 실행하세요.");
  const d = open(DB_PATH);
  const missing = pending(d);
  if (missing.length) { d.close(); throw new Error(`적용하지 않은 DB 변경이 있습니다: ${missing.join(", ")}`); }
  return (current = d);
}
export function closeDb() { current?.close(); current = undefined; }

const files = () => fs.readdirSync(MIGRATIONS).filter((f) => /^\d{4}_.+\.sql$/.test(f)).sort();
function pending(d: Db) {
  d.exec("CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at INTEGER NOT NULL) STRICT");
  const done = new Set(d.prepare("SELECT name FROM schema_migrations").pluck().all());
  return files().filter((f) => !done.has(f));
}

/** 번호 순서로 적용한다. 기존 DB는 먼저 사본을 만들고, 하나라도 실패하면 전부 되돌린다. */
export async function migrate(file = DB_PATH): Promise<{ applied: string[]; copy?: string }> {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const existed = fs.existsSync(file);
  const d = open(file);
  try {
    const todo = pending(d);
    if (!todo.length) return { applied: [] };
    let copy: string | undefined;
    if (existed) {
      copy = path.join(path.dirname(file), "before-migration", `${Date.now()}.db`);
      fs.mkdirSync(path.dirname(copy), { recursive: true });
      await d.backup(copy);
    }
    // 테이블을 다시 만드는 변경에서 연쇄 삭제가 일어나지 않게 검사를 끄고, 끝에서 한 번에 확인한다.
    d.pragma("foreign_keys = OFF");
    d.transaction(() => {
      for (const f of todo) {
        d.exec(fs.readFileSync(path.join(MIGRATIONS, f), "utf8"));
        d.prepare("INSERT INTO schema_migrations(name, applied_at) VALUES(?, ?)").run(f, Date.now());
      }
      const broken = d.pragma("foreign_key_check") as unknown[];
      if (broken.length) throw new Error(`연결이 끊긴 자료 ${broken.length}건이 생겨 되돌렸습니다.`);
    }).immediate();
    return { applied: todo, copy };
  } finally { d.close(); }
}

let last = 0, seq = 0;
/** UUIDv7. 같은 밀리초에 만든 것도 순서가 유지된다. */
export function newId(): string {
  const t = Date.now();
  if (t > last) { last = t; seq = Math.floor(Math.random() * 1024); }
  else if (++seq > 4095) { last++; seq = 0; }
  const ms = last.toString(16).padStart(12, "0");
  const r = crypto.getRandomValues(new Uint8Array(8));
  r[0] = (r[0] & 0x3f) | 0x80;
  const tail = Buffer.from(r).toString("hex");
  return `${ms.slice(0, 8)}-${ms.slice(8)}-7${seq.toString(16).padStart(3, "0")}-${tail.slice(0, 4)}-${tail.slice(4)}`;
}

export function getSetting<T>(key: string, fallback: T): T {
  const v = db().prepare("SELECT value_json FROM settings WHERE key=?").pluck().get(key) as string | undefined;
  return v === undefined ? fallback : (JSON.parse(v) as T);
}
export function setSetting(key: string, value: unknown) {
  db().prepare("INSERT INTO settings(key,value_json,updated_at) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json, updated_at=excluded.updated_at")
    .run(key, JSON.stringify(value), Date.now());
}
