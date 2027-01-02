import { z } from "zod";
import { db, getSetting, newId, setSetting } from "../db.ts";
import { HttpError, nfc, notFound, route, type Ctx } from "../http.ts";
import { monthStart, spentAll, spentBy, spentOwn } from "../ai/budget.ts";
import { FAKE, fits, GROUPS, kindOf, model, models, modelSettings, pick, ready, ref, type Group, type Model, type ServerProvider } from "../ai/catalog.ts";
import { ownModel, pickFor, usable } from "../ai/connections.ts";
import { TASKS, type TaskName } from "../ai/prompts.ts";
import { decide, proposals } from "../ai/proposals.ts";
import { prepare, start, taskSchema, type Run } from "../ai/tasks.ts";
import { name, type Item } from "../ai/context.ts";
import { entry } from "../bible.ts";
import { episode, order } from "../manuscript.ts";
import { profile } from "./works.ts";
import { download } from "./files.ts";

const groups = Object.keys(GROUPS) as Group[];
export const taskName = (t: string) => (t === "image" ? "이미지" : TASKS[t as Exclude<TaskName, "image">]?.name ?? t);
export const hasKey = (m: Model) => !!m.conn || ready()[m.provider as ServerProvider];
export const pub = (m: Model) => ({ id: ref(m), name: m.name, provider: m.provider, kind: m.kind, in: m.in, out: m.out, priced: !m.unpriced, groups: groups.filter((g) => fits(g, m)), ready: hasKey(m) });

route("GET", "/works/:work/ai/options", {}, ({ work, user }) => {
  const mine = profile(work).models, pool = usable(user.id);
  return { fake: FAKE, models: pool.map(pub), groups: groups.map((g) => { const m = pickFor(g, work, pool); return { id: g, name: GROUPS[g].name, kind: kindOf(g), own: ref(m) === mine[g] ? mine[g] : null, model: ref(m), modelName: m.name, ready: hasKey(m) }; }),
    spent: spentBy(user.id), limit: user.monthlyLimitMicros };
});
route("GET", "/admin/models", { access: "owner" }, () => ({ models: models(), defaults: Object.fromEntries(groups.map((g) => [g, pick(g, [modelSettings().defaults[g]]).id])), groups: groups.map((g) => ({ id: g, name: GROUPS[g].name, kind: kindOf(g) })), ready: ready(), extra: modelSettings().extra.map((m) => m.id), fake: FAKE }));
const price = z.number().min(0).max(1000);
const modelSchema = z.object({ id: z.string().trim().min(1).max(100), provider: z.enum(["anthropic", "openai", "google", "openrouter"]), name: z.string().trim().min(1).max(100), kind: z.enum(["text", "image"]), in: price, cacheRead: price, cacheWrite: price, out: price, imageOut: price.optional(), search: z.number().min(0).max(1_000_000).default(14_000), long: z.object({ over: z.number().int(), in: price, cacheRead: price, out: price }).optional() });
route("PUT", "/admin/models", { access: "owner", body: z.object({ defaults: z.record(z.string(), z.string()), extra: z.array(modelSchema).max(50).optional() }) }, ({ body }) => {
  const extra = body.extra ?? modelSettings().extra, all = [...models().filter((m) => !modelSettings().extra.some((x) => x.id === m.id)), ...extra];
  for (const [g, id] of Object.entries(body.defaults)) { const m = all.find((x) => x.id === id); if (!groups.includes(g as Group) || m?.kind !== kindOf(g as Group)) throw new HttpError(400, "invalid", "그 작업에 쓸 수 없는 모델입니다."); }
  setSetting("ai_models", { defaults: body.defaults, extra });
});

route("POST", "/works/:work/ai/estimate", { body: taskSchema }, ({ work, body }) => { const p = prepare(work, body); return { model: ref(p.model), modelName: p.model.name, provider: p.model.provider, reserve: p.model.unpriced ? null : p.reserve, items: p.items }; });
// 비용은 대화를 만들기 전에도 묻지만(chatId가 빔), 보낼 때는 대화가 있어야 한다.
route("POST", "/works/:work/ai", { body: taskSchema.refine((b) => b.task !== "chat" || b.chatId, "대화를 먼저 만드세요.") }, ({ user, work, body }) => ({ runId: start(user, work, prepare(work, body)) }));

const find = (c: Pick<Ctx, "work" | "p">) => { const r = db().prepare("SELECT * FROM ai_runs WHERE id=? AND work_id=?").get(c.p.run, c.work.id) as Run | undefined; if (!r) throw notFound(); return r; };
const failure: Record<string, string> = {
  refusal: "모델이 안전 기준을 이유로 답을 거절했습니다. 요청을 바꾸거나 다른 모델을 골라 보세요.", provider_auth: "제공사 키가 거부됐습니다. 소유자에게 알려 주세요.", rate_limited: "제공사의 요청 한도에 걸렸습니다. 잠시 뒤 다시 시도하세요.",
  overloaded: "제공사 서버가 바쁘거나 멈췄습니다. 잠시 뒤 다시 시도하거나 다른 모델을 고르세요.", provider_rejected: "제공사가 요청을 받지 않았습니다. 모델 이름과 분량을 확인하세요.", network: "제공사와 연결이 끊겼습니다. 받은 글은 보관했습니다.", budget: "예약한 비용을 다 써서 멈췄습니다. 받은 글은 보관했습니다.",
  schema: "모델이 약속한 형식으로 답하지 않았습니다. 다시 시도하세요.", length: "답이 너무 길어 중간에 잘렸습니다.", interrupted: "서버가 멈춰 작업이 끊겼습니다. 받은 글은 보관했습니다. 필요하면 다시 요청하세요.", timeout: "20분이 지나 멈췄습니다. 받은 글은 보관했습니다.", no_credit: "제공사 계정의 잔액이나 지출 한도가 모자랍니다. 소유자에게 알려 주세요.", no_route: "조건에 맞는 서버를 찾지 못했습니다. 모델 ID와 등록한 가격을 확인하거나, 잠시 뒤 다시 시도하세요.", no_key: "서버에 제공사 키가 없습니다.", bad_image: "받은 그림 파일을 읽을 수 없습니다.",
};
/** 내 키로 돌린 작업은 소유자가 아니라 본인이 고쳐야 한다. */
const mineFailure: Record<string, string> = { provider_auth: "제공사가 내 키를 거부했습니다. 내 AI에서 키를 바꾸거나 다시 확인하세요.", no_credit: "연결한 제공사 계정의 잔액이나 지출 한도가 모자랍니다.", cli_limit: "Claude 구독의 사용 한도에 닿았습니다. 시간이 지나면 풀립니다. 급하면 다른 모델을 고르세요.", cli_login: "서버의 Claude Code가 로그아웃됐습니다. 서버에서 claude를 실행해 /login으로 로그인하세요.", cli_missing: "서버에서 claude 명령을 찾지 못했습니다. 작업자를 돌리는 계정에 Claude Code가 설치돼 있는지 확인하세요.", plan_limit: "ChatGPT 요금제나 이 앱에 정해 둔 사용 한도에 닿았습니다. ChatGPT 설정의 사용량에서 확인하거나 다른 모델을 고르세요.", plan_login: "ChatGPT 로그인이 끝났습니다. 내 AI에서 다시 로그인하세요.", plan_denied: "이 ChatGPT 계정으로는 이 요청을 보낼 수 없습니다. 내 AI에서 연결을 다시 확인하세요.", no_key: "이 모델의 연결이 끊겼거나 키를 열 수 없습니다. 내 AI에서 다시 연결하세요.", blocked_url: "연결한 주소가 공개된 https 주소가 아니어서 막았습니다.", provider_rejected: "제공사가 요청을 받지 않았습니다. 모델이 이 작업을 지원하지 않거나 분량이 모델의 한도를 넘었을 수 있습니다. 다른 모델을 골라 보세요." };
export const why = (code: string | null, own = false) => (code ? (own && mineFailure[code]) || (failure[code] ?? "작업을 끝내지 못했습니다. 다시 시도하세요.") : null);
const modelOf = (r: Run) => (r.connection_id ? ownModel({ ...r, connection_id: r.connection_id }) : model(r.model));
export const viewRun = (r: Run, m = modelOf(r)) => ({ id: r.id, task: r.task, taskName: taskName(r.task), status: r.status, model: r.model, modelName: m?.name ?? r.model, provider: r.provider, episodeId: r.episode_id, text: r.output_text, result: r.result_json ? JSON.parse(r.result_json) : null, items: JSON.parse(r.context_json) as Item[],
  reserved: m?.unpriced ? null : r.reserved_micros, cost: m?.unpriced || r.status === "queued" || r.status === "running" ? null : r.cost_micros, error: r.error_code, message: why(r.error_code, !!r.connection_id), createdAt: r.created_at, finishedAt: r.finished_at });
route("GET", "/works/:work/runs", {}, ({ work, q }) => (db().prepare(`SELECT * FROM ai_runs WHERE work_id=? AND (? IS NULL OR episode_id=?) AND (? IS NULL OR task=?) ORDER BY id DESC LIMIT 50`).all(work.id, q.get("episode"), q.get("episode"), q.get("task"), q.get("task")) as Run[]).map((r) => { const { text: _, ...v } = viewRun(r); return v; }));
route("GET", "/works/:work/runs/:run", {}, (c) => { const r = find(c); return { ...viewRun(r), proposals: proposals(c.work.id, "AND run_id=?", r.id) }; });
route("POST", "/works/:work/runs/:run/cancel", { body: z.object({}) }, (c) => {
  const r = find(c);
  // 시작 전이면 비용 없이 바로 닫고, 진행 중이면 작업자가 멈춘다.
  if (!db().prepare("UPDATE ai_runs SET status='cancelled', finished_at=? WHERE id=? AND status='queued'").run(Date.now(), r.id).changes) db().prepare("UPDATE ai_runs SET cancel_requested=1 WHERE id=? AND status='running'").run(r.id);
});
route("GET", "/works/:work/runs/:run/events", {}, (c) => {
  const id = find(c).id, read = db().prepare("SELECT status, output_text AS text, error_code, connection_id FROM ai_runs WHERE id=?"), session = db().prepare("SELECT 1 FROM session WHERE id=?");
  let at = Math.max(0, Number(c.q.get("from")) || 0), timer: NodeJS.Timeout | undefined, last = Date.now(); const enc = new TextEncoder();
  const stop = () => { clearInterval(timer); timer = undefined; };
  const body = new ReadableStream<Uint8Array>({
    start(ctl) {
      const send = (e: string, d: unknown) => { ctl.enqueue(enc.encode(`event: ${e}\ndata: ${JSON.stringify(d)}\n\n`)); last = Date.now(); };
      const poll = () => { try {
        const r = read.get(id) as { status: string; text: string; error_code: string | null; connection_id: string | null } | undefined; if (!r || !session.get(c.user.sessionId)) { stop(); ctl.close(); return; }
        if (r.text.length > at) { send("text", { from: at, text: r.text.slice(at) }); at = r.text.length; }
        if (r.status !== "queued" && r.status !== "running") { send("done", { status: r.status, error: r.error_code, message: why(r.error_code, !!r.connection_id), length: r.text.length }); stop(); ctl.close(); return; }
        // 중간 장비가 조용한 연결을 끊지 않게 15초마다 신호를 보낸다.
        if (Date.now() - last >= 15_000) send("beat", {});
      } catch { stop(); try { ctl.close(); } catch { /* 이미 닫힘 */ } } };
      send("status", { status: (read.get(id) as { status: string }).status }); timer = setInterval(poll, 250); poll();
    }, cancel: stop });
  c.req.signal.addEventListener("abort", stop);
  return new Response(body, { headers: { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store, no-transform", "x-accel-buffering": "no" } });
});

route("GET", "/works/:work/proposals", {}, ({ work, q }) => proposals(work.id, "AND status=? AND (? IS NULL OR target_id=? OR run_id IN (SELECT id FROM ai_runs WHERE episode_id=?))", q.get("status") ?? "pending", q.get("episode"), q.get("episode"), q.get("episode")));
route("POST", "/works/:work/proposals/:id", { body: z.object({ accept: z.boolean(), value: z.record(z.string(), z.unknown()).optional(), version: z.number().int().optional(), place: z.object({ from: z.number().int(), to: z.number().int() }).optional() }) }, ({ work, p, body }) => decide(work.id, p.id, body));

// 일관성 점검 결과
route("GET", "/works/:work/episodes/:id/findings", {}, ({ work, p }) => {
  const e = episode(work.id, p.id), ord = order(work.id);
  return (db().prepare("SELECT f.*, b.name FROM consistency_findings f LEFT JOIN bible_entries b ON b.id=f.entry_id WHERE f.episode_id=? ORDER BY f.id").all(e.id) as Record<string, unknown>[]).map((f) => ({ id: f.id, quote: f.quote, evidence: f.evidence, reason: f.reason, status: f.status, note: f.decision_note, entryId: f.entry_id, entryName: f.name,
    source: f.source_episode_id ? name(ord.get(f.source_episode_id as string)!) : null, sourceId: f.source_episode_id, at: e.content_text.indexOf(f.quote as string), stale: f.episode_version !== e.version }));
});
route("POST", "/works/:work/findings/:id", { body: z.object({ status: z.enum(["open", "text_fixed", "bible_fixed", "intended"]), note: z.string().max(1000).transform(nfc).default("") }) }, ({ work, p, body }) => {
  const f = db().prepare("SELECT entry_id FROM consistency_findings WHERE id=? AND work_id=?").get(p.id, work.id) as { entry_id: string | null } | undefined; if (!f) throw notFound();
  // 의도한 것은 지금의 설정을 기준으로 기억한다. 설정이 바뀌면 다시 묻는다.
  db().prepare("UPDATE consistency_findings SET status=?, decision_note=?, entry_version=coalesce(?,entry_version) WHERE id=?").run(body.status, body.note, f.entry_id ? entry(work.id, f.entry_id).version : null, p.id);
});

// 대화
const chat = (work: string, id: string) => { if (!db().prepare("SELECT 1 FROM chats WHERE id=? AND work_id=?").get(id, work)) throw notFound(); };
route("GET", "/works/:work/chats", {}, ({ work }) => db().prepare("SELECT id,title,updated_at AS updatedAt FROM chats WHERE work_id=? ORDER BY updated_at DESC, id DESC").all(work.id));
route("POST", "/works/:work/chats", { body: z.object({}) }, ({ work }) => { const id = newId(), now = Date.now(); db().prepare("INSERT INTO chats(id,work_id,title,created_at,updated_at) VALUES(?,?,'',?,?)").run(id, work.id, now, now); return { id }; });
route("GET", "/works/:work/chats/:id", {}, ({ work, p }) => { chat(work.id, p.id);
  return (db().prepare("SELECT m.id, m.role, m.text, m.segment, m.created_at AS at, m.run_id FROM chat_messages m WHERE m.chat_id=? ORDER BY m.id").all(p.id) as { id: string; role: string; run_id: string | null }[]).map(({ run_id, ...m }) => {
    const r = run_id ? (db().prepare("SELECT * FROM ai_runs WHERE id=?").get(run_id) as Run | undefined) : undefined, v = r && viewRun(r);
    return { ...m, run: v && { id: v.id, status: v.status, modelName: v.modelName, cost: v.cost, message: v.message, refs: (v.result as { refs?: Item[] } | null)?.refs ?? [], truncated: !!(v.result as { truncated?: boolean } | null)?.truncated, items: v.items, partial: v.status === "failed" || v.status === "cancelled" ? v.text : "" }, proposals: m.role === "assistant" && r ? proposals(work.id, "AND run_id=?", r.id) : [] }; }); });
route("DELETE", "/works/:work/chats/:id", {}, ({ work, p }) => { chat(work.id, p.id); db().prepare("UPDATE ai_runs SET cancel_requested=1 WHERE status IN ('queued','running') AND id IN (SELECT run_id FROM chat_messages WHERE chat_id=?)").run(p.id); db().prepare("DELETE FROM chats WHERE id=?").run(p.id); });

// AI 사용 기록
type Log = { at: number; no: number | null; episode: string; episodeId: string | null; task: string; model: string; provider: string; status: string; kind: string; chars: number; cost: number };
const KIND: Record<string, string> = { episode: "원고", bible: "설정", plot: "플롯", foreshadow: "복선", summary: "요약" };
function log(work: string, episodeId: string | null): Log[] {
  const ord = order(work);
  return (db().prepare("SELECT p.*, r.task, r.model, r.provider, r.cost_micros, r.episode_id FROM proposals p JOIN ai_runs r ON r.id=p.run_id WHERE p.work_id=? AND p.status IN ('accepted','edited') ORDER BY p.decided_at, p.id").all(work) as Record<string, never>[]).map((r) => {
    const id = (r.target_kind === "bible" || r.target_kind === "foreshadow" ? r.episode_id : r.target_id ?? r.episode_id) as string | null, e = id ? ord.get(id) : undefined;
    return { at: r.decided_at as number, no: e?.no ?? null, episode: e?.title ?? "", episodeId: e?.id ?? null, task: taskName(r.task), model: r.model as string, provider: r.provider as string, status: r.status === "edited" ? "고쳐서 수락" : "수락", kind: KIND[r.target_kind], chars: r.accepted_chars as number, cost: r.cost_micros as number }; }).filter((r) => !episodeId || r.episodeId === episodeId);
}
route("GET", "/works/:work/ai/log", {}, ({ work, q }) => log(work.id, q.get("episode")));
route("GET", "/works/:work/ai/log.csv", {}, ({ work, q }) => {
  // 표 계산 프로그램이 =, +, -, @로 시작하는 글을 수식으로 실행하지 않게 막는다.
  const cell = (v: unknown) => { const s = String(v ?? ""); return `"${(/^[=+\-@\t\r]/.test(s) ? `'${s}` : s).replaceAll('"', '""')}"`; }, day = (t: number) => new Date(t + 9 * 3600_000).toISOString().slice(0, 19).replace("T", " ");
  const rows = [["수락 시각(한국)", "회차", "회차 제목", "작업", "대상", "처리", "제공사", "모델", "수락한 글자 수(공백 포함)"], ...log(work.id, q.get("episode")).map((r) => [day(r.at), r.no ?? "", r.episode, r.task, r.kind, r.status, r.provider, r.model, r.chars])];
  return download(`${work.title} AI 사용 기록.csv`, "text/csv; charset=utf-8", `\uFEFF${rows.map((r) => r.map(cell).join(",")).join("\r\n")}\r\n`);
});
route("GET", "/usage", {}, ({ user }) => ({ since: monthStart(), spent: spentBy(user.id), own: spentOwn(user.id), limit: user.monthlyLimitMicros, ...(user.role === "owner" ? { all: spentAll(), globalLimit: getSetting("global_limit_micros", 100_000_000) } : {}),
  byTask: (db().prepare("SELECT task, count(*) AS n, sum(cost_micros) AS cost FROM ai_runs WHERE user_id=? AND connection_id IS NULL AND created_at>=? AND status NOT IN ('queued','running') GROUP BY task ORDER BY cost DESC").all(user.id, monthStart()) as { task: string; n: number; cost: number }[]).map((r) => ({ ...r, name: taskName(r.task) })) }));
