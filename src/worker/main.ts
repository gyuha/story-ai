import { closeDb, setSetting } from "../server/db.ts";
import { FAKE } from "../server/ai/catalog.ts";
import { announce, claim, execute, reap } from "./run.ts";
import { maintain } from "./maintain.ts";

const MAX = 4, running = new Set<Promise<unknown>>(), abort = new AbortController(); let stopping = false, day = "", beat = 0;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
if (FAKE && process.env.NODE_ENV === "production" && process.env.AI_FAKE_OK !== "1") throw new Error("운영 환경에서는 시험용 AI를 쓸 수 없습니다. AI_FAKE를 지우세요.");
announce(); console.log(JSON.stringify({ at: new Date().toISOString(), level: "info", event: "worker_started", fake: FAKE }));
async function stop() {
  if (stopping) return; stopping = true;
  // 새 작업을 받지 않고, 하던 작업은 최대 2분 기다린다.
  const t = setTimeout(() => abort.abort(), 110_000); await Promise.allSettled(running); clearTimeout(t); closeDb(); process.exit(0);
}
process.on("SIGTERM", stop); process.on("SIGINT", stop);
while (!stopping) {
  const now = Date.now();
  if (now - beat > 15_000) { beat = now; reap(now); setSetting("worker_heartbeat", now); }
  const today = new Date(now + 9 * 3600_000).toISOString().slice(0, 10);
  if (today !== day) { day = today; await maintain(now).catch((e: Error) => console.error(JSON.stringify({ level: "error", event: "maintain", kind: e.name }))); }
  const run = running.size < MAX ? claim() : undefined;
  if (!run) { await sleep(200); continue; }
  const job: Promise<unknown> = execute(run, abort.signal).finally(() => running.delete(job)); running.add(job);
}
