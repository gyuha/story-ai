import Database from "better-sqlite3";
import path from "node:path";
const g = globalThis as unknown as { __db?: Database.Database };
export const db = (g.__db ??= open());
function open() {
  const d = new Database(process.env.DB_PATH ?? path.join(process.cwd(), "data/app.db"));
  for (const p of ["journal_mode=WAL", "synchronous=FULL", "foreign_keys=ON", "busy_timeout=5000"]) d.pragma(p);
  return d;
}
