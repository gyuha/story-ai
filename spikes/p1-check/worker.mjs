// 가짜 AI 작업자: silent초 동안 침묵한 뒤 seconds초 동안 1초마다 글을 쌓는다.
import Database from "better-sqlite3";
const db = new Database(process.env.DB_PATH ?? "data/app.db");
for (const p of ["journal_mode=WAL", "synchronous=FULL", "foreign_keys=ON", "busy_timeout=5000"]) db.pragma(p);
const claim = db.prepare("UPDATE ai_runs SET status='running', heartbeat_at=? WHERE id=(SELECT id FROM ai_runs WHERE status='queued' ORDER BY created_at LIMIT 1) RETURNING id, input_json");
const add = db.prepare("UPDATE ai_runs SET output_text=output_text||?, heartbeat_at=? WHERE id=?");
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function run({ id, input_json }) {
  const { silent = 0, seconds } = JSON.parse(input_json);
  await wait(silent * 1000);
  for (let i = 0; i < seconds; i++) { add.run(`[${i}]린은 펜을 들었다. `, Date.now(), id); await wait(1000); }
  db.prepare("UPDATE ai_runs SET status='succeeded', finished_at=? WHERE id=?").run(Date.now(), id);
}
for (;;) { const r = claim.get(Date.now()); if (r) run(r); else await wait(300); }
