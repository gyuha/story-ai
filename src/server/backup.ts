import fs from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import Database from "better-sqlite3";
import { DATA_DIR, db, DB_PATH, FILES_DIR, getSetting, migrate, open, setSetting } from "./db.ts";
import { secret } from "./secrets.ts";

export const BACKUP_DIR = path.resolve(process.env.BACKUP_DIR ?? path.join(DATA_DIR, "backup"));
export type BackupStatus = { db?: { at: number; ok: boolean; error?: string }; external?: { at: number; ok: boolean; error?: string } };
export const backupStatus = () => getSetting<BackupStatus>("backup_status", {});
const note = (k: keyof BackupStatus, ok: boolean, error?: string) => setSetting("backup_status", { ...backupStatus(), [k]: { at: Date.now(), ok, ...(error ? { error } : {}) } });

const day = (t: number) => new Date(t + 9 * 3600_000).toISOString().slice(0, 10);
export function check(file: string) {
  const d = new Database(file, { readonly: true });
  try {
    const r = d.pragma("integrity_check", { simple: true });
    if (r !== "ok") throw new Error("백업 파일의 무결성 검사에 실패했습니다.");
    if ((d.pragma("foreign_key_check") as unknown[]).length) throw new Error("백업 파일에 연결이 끊긴 자료가 있습니다.");
  } finally { d.close(); }
}

/** 실행 중인 DB의 사본을 만들고 검사한 뒤에만 이름을 바꿔 보관한다. 일 14개, 월 12개. */
export async function snapshot(now = Date.now()): Promise<string> {
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  const tmp = path.join(BACKUP_DIR, `.writing-${process.pid}.db`), out = path.join(BACKUP_DIR, `day-${day(now)}.db`);
  try {
    await db().backup(tmp);
    // WAL 표시를 지워 사본이 파일 하나로 끝나게 한다.
    const t = new Database(tmp); t.pragma("journal_mode = DELETE"); t.close();
    check(tmp);
    const month = path.join(BACKUP_DIR, `month-${day(now).slice(0, 7)}.db`);
    if (!fs.existsSync(month)) fs.copyFileSync(tmp, month);
    fs.renameSync(tmp, out);
    for (const [prefix, keep] of [["day-", 14], ["month-", 12]] as const)
      fs.readdirSync(BACKUP_DIR).filter((f) => f.startsWith(prefix) && f.endsWith(".db")).sort().slice(0, -keep).forEach((f) => fs.rmSync(path.join(BACKUP_DIR, f)));
    note("db", true);
    return out;
  } catch (e) { note("db", false, (e as Error).message.slice(0, 200)); throw e; }
  finally { for (const s of ["", "-wal", "-shm", "-journal"]) fs.rmSync(tmp + s, { force: true }); }
}

/** restic으로 DB 사본과 파일을 암호화해 외부에 보낸다. 저장소를 정하지 않았으면 하지 않는다. */
export async function external(): Promise<boolean> {
  const repo = secret("RESTIC_REPOSITORY"), password = secret("RESTIC_PASSWORD");
  if (!repo || !password) return false;
  const env = { ...process.env, RESTIC_REPOSITORY: repo, RESTIC_PASSWORD: password, AWS_ACCESS_KEY_ID: secret("AWS_ACCESS_KEY_ID"), AWS_SECRET_ACCESS_KEY: secret("AWS_SECRET_ACCESS_KEY") };
  const run = (...a: string[]) => promisify(execFile)(process.env.RESTIC_BIN ?? "restic", a, { env, timeout: 30 * 60_000, maxBuffer: 1e7 });
  try {
    fs.mkdirSync(FILES_DIR, { recursive: true });
    await run("backup", "--quiet", "--tag", "story-ai", BACKUP_DIR, FILES_DIR);
    await run("forget", "--quiet", "--tag", "story-ai", "--keep-hourly", "24", "--keep-daily", "14", "--keep-monthly", "12", "--prune");
    note("external", true);
    return true;
  } catch (e) {
    // 저장소 주소가 화면에 나오지 않도록 종료 코드만 남긴다.
    note("external", false, `restic 종료 코드 ${(e as { code?: unknown }).code ?? "알 수 없음"}`);
    throw new Error("외부 백업에 실패했습니다.");
  }
}

/** 빈 데이터 폴더에 복원한다. 이미 DB가 있으면 손대지 않는다. */
export async function restore(dbFile: string, filesDir?: string): Promise<{ works: number; episodes: number; missing: string[] }> {
  if (fs.existsSync(DB_PATH)) throw new Error(`${DATA_DIR}에 이미 DB가 있습니다. 빈 폴더를 DATA_DIR로 지정하세요.`);
  check(dbFile);
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.copyFileSync(dbFile, DB_PATH);
  if (filesDir) fs.cpSync(filesDir, FILES_DIR, { recursive: true });
  await migrate(DB_PATH);
  const d = open(DB_PATH);
  try {
    const n = (t: string) => d.prepare(`SELECT count(*) FROM ${t}`).pluck().get() as number;
    const missing = (d.prepare("SELECT storage_path FROM assets").pluck().all() as string[]).filter((f) => !fs.existsSync(path.join(FILES_DIR, f)));
    return { works: n("works"), episodes: n("episodes"), missing };
  } finally { d.close(); }
}
