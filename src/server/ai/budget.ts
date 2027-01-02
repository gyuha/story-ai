import { db, getSetting, newId } from "../db.ts";
import { HttpError, type User } from "../http.ts";

/** 한국 시간 이번 달 1일 0시 */
export function monthStart(now = Date.now()): number {
  const k = new Date(now + 9 * 3600_000);
  return Date.UTC(k.getUTCFullYear(), k.getUTCMonth(), 1) - 9 * 3600_000;
}
// 끝난 작업은 실제 비용, 진행 중인 작업은 예약액으로 센다. 사용자가 자기 키로 돌린 작업은 한도와 상관없다.
const ALL = "SELECT coalesce(sum(CASE WHEN status IN ('queued','running') THEN reserved_micros ELSE cost_micros END),0) FROM ai_runs WHERE created_at>=?", SUM = `${ALL} AND connection_id IS NULL`;
export const spentBy = (userId: string) => db().prepare(`${SUM} AND user_id=?`).pluck().get(monthStart(), userId) as number;
export const spentOwn = (userId: string) => db().prepare(`${ALL} AND connection_id IS NOT NULL AND user_id=?`).pluck().get(monthStart(), userId) as number;
export const spentAll = () => db().prepare(SUM).pluck().get(monthStart()) as number;

export const usd = (m: number) => `$${(m / 1e6).toFixed(2)}`;
export const MAX_ACTIVE = 4;

export type NewRun = { workId: string; episodeId?: string | null; task: string; provider: string; model: string; promptVersion: string; input: object; context?: object[]; reserve: number; connection?: string };

/** 한도 확인과 예약을 한 트랜잭션에서 한다. 동시에 여러 번 눌러도 한도를 넘지 않는다. */
export function reserve(user: User, r: NewRun): string {
  const id = newId();
  db().transaction(() => {
    const active = db().prepare("SELECT count(*) FROM ai_runs WHERE user_id=? AND status IN ('queued','running')").pluck().get(user.id) as number;
    if (active >= MAX_ACTIVE) throw new HttpError(429, "too_many_runs", `AI 작업은 한 번에 ${MAX_ACTIVE}개까지 돌릴 수 있습니다. 끝나면 다시 요청하세요.`);
    const mine = db().prepare("SELECT monthlyLimitMicros FROM users WHERE id=?").pluck().get(user.id) as number;
    const left = Math.min(mine - spentBy(user.id), getSetting("global_limit_micros", 100_000_000) - spentAll());
    if (!r.connection && r.reserve > left) throw new HttpError(402, "over_limit", `이번 달 한도를 넘을 수 있어 시작하지 않았습니다. 이 작업의 최대 예상 비용은 ${usd(r.reserve)}, 남은 한도는 ${usd(Math.max(0, left))}입니다.`, { need: r.reserve, left: Math.max(0, left) });
    db().prepare(`INSERT INTO ai_runs(id,user_id,work_id,episode_id,task,provider,model,prompt_version,status,input_json,context_json,reserved_micros,connection_id,created_at)
      VALUES(?,?,?,?,?,?,?,?,'queued',?,?,?,?,?)`).run(id, user.id, r.workId, r.episodeId ?? null, r.task, r.provider, r.model, r.promptVersion, JSON.stringify(r.input), JSON.stringify(r.context ?? []), r.reserve, r.connection ?? null, Date.now());
  }).immediate();
  return id;
}
