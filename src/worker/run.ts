import { db, setSetting } from "../server/db.ts";
import { cost, FAKE, model, worst, type Model, type ProviderName } from "../server/ai/catalog.ts";
import { CHAT_TOOLS, schemaOf } from "../server/ai/prompts.ts";
import { chatHistory, finish, type Run, type RunInput } from "../server/ai/tasks.ts";
import { workTools } from "../server/ai/tools.ts";
import { finishImage, imageData } from "../server/ai/images.ts";
import { ProviderError, type Hooks, type Provider, type Usage } from "../server/ai/types.ts";
import { anthropic } from "../server/ai/providers/anthropic.ts";
import { openai } from "../server/ai/providers/openai.ts";
import { google } from "../server/ai/providers/google.ts";
import { openrouter } from "../server/ai/providers/openrouter.ts";
import { fake } from "../server/ai/providers/fake.ts";
import { secret } from "../server/secrets.ts";

const KEYS: Record<ProviderName, string> = { anthropic: "ANTHROPIC_API_KEY", openai: "OPENAI_API_KEY", google: "GEMINI_API_KEY", openrouter: "OPENROUTER_API_KEY" };
const made: Partial<Record<ProviderName, Provider>> = {};
function provider(p: ProviderName): Provider {
  if (FAKE) return fake;
  const apiKey = secret(KEYS[p]); if (!apiKey) throw Object.assign(new Error("no key"), { code: "no_key" });
  return (made[p] ??= { anthropic, openai, google, openrouter }[p]({ apiKey }));
}
/** 키 자체가 아니라 키가 있는지만 알린다. 웹 서버는 키를 읽지 않는다. */
export const announce = () => setSetting("providers", Object.fromEntries(Object.entries(KEYS).map(([p, k]) => [p, !!secret(k)])));

export const TICK = 500, STALE = 120_000, LIMIT = 20 * 60_000;
export function claim(): Run | undefined {
  return db().transaction(() => {
    const id = db().prepare("SELECT id FROM ai_runs WHERE status='queued' ORDER BY created_at, id LIMIT 1").pluck().get() as string | undefined;
    if (!id) return undefined;
    db().prepare("UPDATE ai_runs SET status='running', heartbeat_at=? WHERE id=?").run(Date.now(), id);
    return db().prepare("SELECT * FROM ai_runs WHERE id=?").get(id) as Run;
  }).immediate();
}
/** 갑자기 멈춘 작업을 실패로 닫는다. 이중 과금을 피하려고 다시 실행하지 않고, 실제 비용을 모르므로 예약액을 비용으로 센다. */
export const reap = (now = Date.now()) => db().prepare("UPDATE ai_runs SET status='failed', error_code='interrupted', cost_micros=reserved_micros, finished_at=? WHERE status='running' AND heartbeat_at<?").run(now, now - STALE).changes;

function codeOf(e: unknown): string {
  const x = e as { status?: number; code?: unknown };
  if (e instanceof ProviderError) return e.code;
  if (x.status === 401 || x.status === 403) return "provider_auth"; if (x.status === 429) return "rate_limited"; if (x.status === 400 || x.status === 404 || x.status === 413 || x.status === 422) return "provider_rejected";
  if (x.status && x.status >= 500) return "overloaded"; if (typeof x.code === "string" && ["no_key", "budget", "provider", "network", "bad_image"].includes(x.code)) return x.code; if (x.status === undefined && e instanceof Error && /connection|fetch|socket|terminated|network/i.test(`${e.name} ${e.message}`)) return "network";
  return "internal";
}

export async function execute(run: Run, stopAll?: AbortSignal) {
  const m = model(run.model) as Model, input = JSON.parse(run.input_json) as RunInput, ctl = new AbortController(), seen: Usage[] = [];
  let text = "", saved = "", spent = 0, pending = 0, cancelled = false;
  const beat = db().prepare("UPDATE ai_runs SET heartbeat_at=?, output_text=? WHERE id=? AND status='running'"), flag = db().prepare("SELECT cancel_requested FROM ai_runs WHERE id=?").pluck();
  // 0.5초마다 취소 요청을 보고, 받은 글이 늘었으면 쌓는다.
  const timer = setInterval(() => { if (flag.get(run.id)) { cancelled = true; ctl.abort(new Error("cancelled")); } if (text !== saved || Date.now() % 5000 < TICK) { saved = text; beat.run(Date.now(), text, run.id); } }, TICK);
  const guard = setTimeout(() => ctl.abort(new Error("timeout")), LIMIT); const onStop = () => ctl.abort(new Error("shutdown")); stopAll?.addEventListener("abort", onStop);
  const web = input.web ?? 0;
  const hooks = (bound: (n: number) => number): Hooks => ({ signal: ctl.signal, onText: (t) => { text += t; },
    allow: (n) => { const b = bound(n); if (spent + b > run.reserved_micros) return false; pending = b; return true; },
    usage: (u) => { spent += cost(m, u); pending = 0; seen.push(u); } });
  const close = (status: string, code: string | null, result: object | null) => db().prepare("UPDATE ai_runs SET status=?, error_code=?, result_json=?, output_text=?, usage_json=?, cost_micros=?, heartbeat_at=?, finished_at=? WHERE id=?")
    .run(status, code, result ? JSON.stringify(result) : null, text, JSON.stringify(seen), Math.min(spent + pending, Math.max(spent, run.reserved_micros)), Date.now(), Date.now(), run.id);
  try {
    const p = provider(run.provider as ProviderName);
    if (run.task === "image") {
      const img = input as RunInput & { image: { prompt: string; refs: string[]; ratio: string; large: boolean } };
      const r = await p.image!({ model: run.model, prompt: img.image.prompt, refs: img.image.refs.map((id) => imageData(run.work_id!, id)), ratio: img.image.ratio, large: img.image.large }, hooks(() => run.reserved_micros));
      if (r.stop === "refusal" || !r.data) return close("failed", "refusal", null);
      const done = await finishImage(run, input, r.data); return db().transaction(() => close("succeeded", null, done())).immediate();
    }
    const schema = schemaOf(run.task, input.meta), chat = run.task === "chat", tools = chat ? workTools(run.work_id!) : undefined, meta = input.meta as { chatId: string; segment: number };
    const r = await p.run({ task: run.task, model: run.model, effort: input.effort, system: input.system, history: chat ? chatHistory(meta.chatId, meta.segment) : [], parts: input.parts.map((x) => ("asset" in x ? imageData(run.work_id!, x.asset) : x)),
      tools: chat ? CHAT_TOOLS : undefined, exec: tools?.exec, schema, web: input.web, maxOutput: input.maxOutput, maxSteps: input.maxSteps }, hooks((n) => worst(m, n, input.maxOutput, web)));
    if (r.text.length > text.length) text = r.text;
    if (r.stop === "refusal" || r.stop === "schema" || r.stop === "budget") return close("failed", r.stop, null);
    if (schema && (r.json === undefined || r.json === null || (run.task === "entry" && !String((r.json as { description?: unknown }).description ?? "").trim()))) return close("failed", r.stop === "length" ? "length" : "schema", null);
    db().transaction(() => {
      if (!db().prepare("SELECT 1 FROM works WHERE id=? AND deleted_at IS NULL").get(run.work_id)) return close("cancelled", null, null);
      close("succeeded", null, finish(run, input, r, { refs: tools?.refs ?? [], drafts: tools?.drafts ?? [] }));
    }).immediate();
  } catch (e) {
    const status = (e as { status?: number }).status;
    // 제공사가 오류 응답을 준 요청은 청구되지 않는다. 도중에 끊긴 요청은 얼마나 썼는지 몰라 최대치로 센다.
    if (typeof status === "number" && status >= 400) pending = 0;
    const why = (ctl.signal.reason as Error | undefined)?.message, code = cancelled ? null : why === "timeout" ? "timeout" : why === "shutdown" ? "interrupted" : codeOf(e);
    close(cancelled ? "cancelled" : "failed", code, null);
    if (code) console.error(JSON.stringify({ at: new Date().toISOString(), level: "error", run: run.id, task: run.task, model: run.model, code, kind: (e as Error).name, status, ...(code === "internal" ? { where: (e as Error).stack?.split("\n").slice(1, 4).map((s) => s.trim()) } : {}) }));
  } finally { clearInterval(timer); clearTimeout(guard); stopAll?.removeEventListener("abort", onStop); }
}
