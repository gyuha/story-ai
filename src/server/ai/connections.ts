import { db } from "../db.ts";
import { type Work } from "../http.ts";
import { profile } from "../routes/works.ts";
import { models, modelSettings, pick, type Group, type Model, type ProviderName } from "./catalog.ts";

/** 연결에 담아 두는 모델. 가격은 제공사가 알려 준 때만 있다(100만 토큰당 달러). */
export type Listed = { id: string; name: string; kind: "text" | "image"; on: boolean; manual?: boolean; in?: number; out?: number; max?: number };
export type Conn = { id: string; user_id: string; provider: ProviderName; name: string; base_url: string | null; key_sealed: string | null; key_hint: string; status: "checking" | "ok" | "failed"; error_code: string | null; models_json: string; checked_at: number | null; created_at: number; account_json?: string | null };
export const listed = (c: Conn) => JSON.parse(c.models_json) as Listed[];
/** 키를 잠글 때 함께 묶는 값 */
export const bind = (c: Pick<Conn, "id" | "user_id" | "provider" | "base_url">) => [c.id, c.user_id, c.provider, c.base_url ?? ""].join("|");
// 끊는 중인 구독 연결은 작업자가 로그아웃을 마치면 지운다. 그동안 없는 것으로 친다.
export const connections = (userId: string) => db().prepare("SELECT * FROM ai_connections WHERE user_id=? AND error_code IS NOT 'leaving' ORDER BY created_at, id").all(userId) as Conn[];
export const connection = (id: string) => db().prepare("SELECT * FROM ai_connections WHERE id=? AND error_code IS NOT 'leaving'").get(id) as Conn | undefined;

function toModel(c: Pick<Conn, "id" | "provider" | "name">, x: Listed, known = models().find((m) => m.provider === c.provider && m.id === x.id)): Model {
  const name = `${(known?.name ?? x.name).replace(/ \(OpenRouter\)$/, "")} (${c.name})`, own = { name, conn: c.id, max: x.max };
  if (known) return { ...known, ...own };
  // 전용 코드는 목록에 있는 최신 모델에 맞춰져 있다. 모르는 모델은 모델별 차이를 맞춰 주는 AI SDK로 부른다.
  const i = x.in ?? 0; return { id: x.id, provider: c.provider, kind: x.kind, in: i, cacheRead: i, cacheWrite: i, out: x.out ?? 0, search: 0, sdk: !["openrouter", "chatgpt", "claude-code"].includes(c.provider) && x.kind === "text", unpriced: x.in === undefined, ...own };
}
/** 이미 시작한 작업의 모델. 그 사이 연결을 끊었거나 모델이 목록에서 빠졌어도 답한다. */
export function ownModel(r: { connection_id: string; provider: string; model: string }): Model {
  const c = connection(r.connection_id), x = c && listed(c).find((m) => m.id === r.model);
  return toModel(c ?? { id: r.connection_id, provider: r.provider as ProviderName, name: "끊은 연결" }, x ?? { id: r.model, name: r.model, kind: "text", on: false });
}

export type Prefs = { defaults: Partial<Record<Group, string>>; off: string[] };
export function prefs(userId: string): Prefs {
  const r = db().prepare("SELECT defaults_json, off_json FROM ai_prefs WHERE user_id=?").get(userId) as { defaults_json: string; off_json: string } | undefined;
  return r ? { defaults: JSON.parse(r.defaults_json), off: JSON.parse(r.off_json) } : { defaults: {}, off: [] };
}
export const savePrefs = (userId: string, p: Prefs) => void db().prepare("INSERT INTO ai_prefs(user_id,defaults_json,off_json) VALUES(?,?,?) ON CONFLICT(user_id) DO UPDATE SET defaults_json=excluded.defaults_json, off_json=excluded.off_json").run(userId, JSON.stringify(p.defaults), JSON.stringify(p.off));

/** 이 사용자가 켜 둔 모델. 내 연결을 앞에 둔다. */
export function usable(userId: string): Model[] {
  const off = new Set(prefs(userId).off), all = models();
  return [...connections(userId).flatMap((c) => listed(c).filter((x) => x.on).map((x) => toModel(c, x, all.find((m) => m.provider === c.provider && m.id === x.id)))), ...all.filter((m) => !off.has(m.id))];
}
/** 작품 설정 → 내 기본값 → 소유자 기본값 → 초기값 순서로 고른다. */
export const pickFor = (g: Group, work: Work, pool = usable(work.owner_id)) => pick(g, [profile(work).models[g], prefs(work.owner_id).defaults[g], modelSettings().defaults[g]], pool);
