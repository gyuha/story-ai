import { z } from "zod";
import { db, newId } from "../db.ts";
import { bad, HttpError, nfc, notFound, type User, type Work } from "../http.ts";
import { entries, entrySchema, foreshadows, KIND_NAME } from "../bible.ts";
import { episode, order } from "../manuscript.ts";
import { matcher } from "../../shared/mentions.ts";
import { build, name, workInfo, type Item } from "./context.ts";
import { reserve } from "./budget.ts";
import { fits, ready, ref, worst, type Group, type Model, type ServerProvider } from "./catalog.ts";
import { pickFor, usable } from "./connections.ts";
import { CHAT_TOOLS, schemaOf, TASKS, versionOf, type TaskName } from "./prompts.ts";
import { insert, textChange, type Draft } from "./proposals.ts";
import { inputBound, type Effort, type Reply } from "./types.ts";

export type InPart = { text: string; cache?: boolean } | { asset: string };
export type RunInput = { effort: Effort; system: string; parts: InPart[]; maxOutput: number; maxSteps: number; web?: number; meta: Record<string, unknown> };
export type Run = { id: string; user_id: string; work_id: string | null; episode_id: string | null; task: TaskName; provider: string; model: string; prompt_version: string; status: string; input_json: string; context_json: string; output_text: string; result_json: string | null; usage_json: string; reserved_micros: number; cost_micros: number; error_code: string | null; cancel_requested: number; heartbeat_at: number | null; created_at: number; finished_at: number | null; connection_id: string | null };

const ask = z.string().max(4000).transform(nfc).default(""), ep = z.string(), size = z.number().int().min(100).max(12_000);
const extra = { model: z.string().max(200).optional() };
export const taskSchema = z.discriminatedUnion("task", [
  z.object({ task: z.literal("draft"), episodeId: ep, version: z.number().int(), at: z.number().int().min(0), chars: size, instruction: ask, ...extra }),
  z.object({ task: z.literal("continue"), episodeId: ep, version: z.number().int(), at: z.number().int().min(0), chars: size, instruction: ask, ...extra }),
  z.object({ task: z.literal("revise"), episodeId: ep, version: z.number().int(), from: z.number().int().min(0), to: z.number().int(), mode: z.enum(["fix", "expand", "shrink", "tone"]), instruction: ask, ...extra }),
  z.object({ task: z.literal("ideas"), episodeId: ep.optional(), kind: z.enum(["전개", "대사", "이름", "제목"]), instruction: ask, ...extra }),
  z.object({ task: z.literal("entry"), kind: z.enum(["character", "place", "item", "faction", "term", "event", "rule"]), draft: z.string().max(20_000).transform(nfc).default(""), instruction: ask, ...extra }),
  z.object({ task: z.literal("start"), instruction: z.string().trim().min(1, "아이디어를 한 문장이라도 적어 주세요.").max(4000).transform(nfc), ...extra }),
  z.object({ task: z.literal("chat"), chatId: z.string(), text: z.string().trim().min(1, "질문을 적어 주세요.").max(20_000).transform(nfc), episodeId: ep.optional(), selection: z.string().max(20_000).transform(nfc).optional(), ...extra }),
  z.object({ task: z.enum(["synopsis", "summarize", "check", "review"]), episodeId: ep, ...extra }),
  z.object({ task: z.literal("style"), episodeIds: z.array(ep).max(20).default([]), sample: z.string().max(60_000).transform(nfc).default(""), ...extra }),
  z.object({ task: z.literal("research"), question: z.string().trim().min(1, "질문을 적어 주세요.").max(2000).transform(nfc), background: z.string().max(1000).transform(nfc).default(""), ...extra }),
  z.object({ task: z.literal("ask_notes"), noteIds: z.array(z.string()).min(1, "자료를 하나 이상 고르세요.").max(30), question: z.string().trim().min(1, "질문을 적어 주세요.").max(2000).transform(nfc), ...extra }),
]);
export type TaskInput = z.output<typeof taskSchema>;
export type Prepared = { task: TaskName; model: Model; input: RunInput; items: Item[]; reserve: number; episodeId: string | null };

const readable = (body: string) => {
  if (!body.trim()) throw bad("본문이 비어 있습니다.");
  if (body.length > 100_000) throw bad("한 회차가 10만 자를 넘어 한 번에 볼 수 없습니다. 회차를 나누세요.");
};
const MODE = { fix: "문장을 다듬는다. 뜻과 분량은 유지한다.", expand: "감각, 행동, 심리를 더해 늘린다.", shrink: "꼭 필요한 내용만 남겨 줄인다.", tone: "어조를 바꾼다. 일어나는 일은 유지한다." };
const T = (t: string, body: string, attr = "") => `<${t}${attr}>\n${body}\n</${t}>`;
const CHAT_STEPS = 8;

export function choose(group: Group, work: Work, want?: string): Model {
  const pool = usable(work.owner_id), m = want ? pool.find((x) => ref(x) === want) : pickFor(group, work, pool);
  if (!m || !fits(group, m)) throw bad("이 작업에 쓸 수 없거나 꺼 둔 모델입니다.");
  if (!m.conn && !ready()[m.provider as ServerProvider]) throw new HttpError(409, "provider_not_ready", `${m.name}을 쓸 키가 없습니다. 내 AI에서 본인 키를 연결하거나 다른 모델을 고르세요.`);
  if (!m.conn && !pool.some((x) => ref(x) === ref(m))) throw new HttpError(409, "model_off", `기본 모델인 ${m.name}을 꺼 두었습니다. 내 AI에서 다시 켜거나 다른 기본 모델을 고르세요.`);
  return m;
}
/** 같은 모델로 나눈 구간의 원문. 고치지 않고 순서대로 되돌려 보낸다. */
export const chatHistory = (chatId: string, segment: number) =>
  (db().prepare("SELECT provider_json FROM chat_messages WHERE chat_id=? AND segment=? AND provider_json IS NOT NULL ORDER BY id").pluck().all(chatId, segment) as string[]).flatMap((j) => JSON.parse(j) as unknown[]);
export function prepare(work: Work, b: TaskInput): Prepared {
  const spec = TASKS[b.task], model = choose(spec.group, work, b.model), meta: Record<string, unknown> = {};
  const e = "episodeId" in b && b.episodeId ? episode(work.id, b.episodeId) : undefined, body = e?.content_text ?? "", place = e && order(work.id).get(e.id)!;
  const parts: InPart[] = []; let items: Item[] = [], maxOutput = 8000, web: number | undefined, maxSteps = 1, history: unknown[] = [];
  const ctx = (o: Omit<Parameters<typeof build>[1], "episodeId">, request: string) => { const c = build(work, { episodeId: e?.id, ...o }); items = c.items; if (c.stable) parts.push({ text: c.stable, cache: true }); parts.push({ text: `${c.variable}\n\n${T("요청", request)}`.trim() }); return c; };
  if ("version" in b && e!.version !== b.version) throw new HttpError(409, "conflict", "원고가 먼저 저장되어야 합니다. 저장이 끝난 뒤 다시 눌러 주세요.", { version: e!.version });

  if (b.task === "draft" || b.task === "continue") {
    if (b.at > body.length) throw bad("커서 위치가 올바르지 않습니다.");
    const before = body.slice(0, b.at); if (b.task === "continue" && !before.trim()) throw bad("이어 쓸 본문이 없습니다. 초안을 쓰거나 몇 문장을 먼저 적어 주세요.");
    ctx({ before, look: b.instruction }, `${b.task === "draft" ? "이번 회차 장면 계획에 따라 소설 본문 초안을 쓴다." : "본문에 이어지는 글을 쓴다."} 분량은 공백 포함 ${b.chars.toLocaleString()}자 안팎.${b.instruction ? `\n${b.instruction}` : ""}`);
    maxOutput = Math.min(48_000, 8000 + b.chars * 3); Object.assign(meta, { at: b.at, version: b.version });
  } else if (b.task === "revise") {
    const target = body.slice(b.from, b.to); if (b.to <= b.from || b.to > body.length || !target.trim()) throw bad("다듬을 문장을 선택하세요.");
    if (target.length > 20_000) throw bad("한 번에 2만 자까지 다듬을 수 있습니다.");
    if (b.mode === "tone" && !b.instruction) throw bad("어떤 어조로 바꿀지 적어 주세요.");
    ctx({ before: body.slice(Math.max(0, b.from - 3000), b.from), look: `${target}\n${b.instruction}` }, `<고칠 부분>을 다음과 같이 고친다. ${MODE[b.mode]}${b.instruction ? `\n${b.instruction}` : ""}\n\n${T("고칠 부분", target)}\n\n${T("바로 뒤에 오는 글", body.slice(b.to, b.to + 800) || "(없음)")}`);
    maxOutput = Math.min(64_000, 6000 + target.length * (b.mode === "expand" ? 6 : 3)); Object.assign(meta, { from: b.from, to: b.to, version: b.version });
  } else if (b.task === "ideas") {
    ctx({ before: body.slice(-6000), look: b.instruction }, `${b.kind} 후보를 서로 다른 방향으로 5개 낸다.${b.instruction ? `\n${b.instruction}` : ""}`); meta.kind = b.kind;
  } else if (b.task === "entry") {
    // 이름이 나온 설정만 내용을 보내고, 나머지는 겹치지 않도록 이름만 알린다.
    const all = entries(work.id).map((x) => `${KIND_NAME[x.kind]} ${x.name}`).join(", ").slice(0, 10_000);
    ctx({ look: `${b.instruction}\n${b.draft}` }, `새 ${KIND_NAME[b.kind]} 설정 하나를 쓴다.${b.instruction ? `\n${b.instruction}` : ""}${all ? `\n\n${T("이미 있는 이름", all)}` : ""}${b.draft.trim() ? `\n\n${T("작가가 적은 것", b.draft)}` : ""}`); meta.kind = b.kind;
  } else if (b.task === "start") { parts.push({ text: `${workInfo(work)}\n\n${T("요청", `이 아이디어로 시작할 작품을 구상한다.\n${b.instruction}`)}` }); items = [{ kind: "work", label: "작품 정보", included: true }]; }
  else if (b.task === "synopsis") {
    // 줄거리는 이 회차만 읽으면 되므로 설정과 앞 회차를 보내지 않아 비용을 줄인다.
    readable(body); parts.push({ text: `${T("요약할 회차", body, ` 제목="${name(place!)}"`)}\n\n${T("요청", "이 회차의 줄거리를 요약한다.")}` });
    items = [{ kind: "episode", id: e!.id, label: `${name(place!)} 전체 원문`, included: true, version: e!.version }]; Object.assign(meta, { version: e!.version });
  } else if (b.task === "summarize" || b.task === "check" || b.task === "review") {
    readable(body);
    const c = build(work, { episodeId: e!.id, look: body }); items = c.items; if (c.stable) parts.push({ text: c.stable, cache: true });
    let more = "";
    if (b.task === "check") {
      // 요약은 세부를 잃으므로, 같은 설정이 많이 나온 앞 회차는 원문을 함께 읽는다.
      const all = entries(work.id), find = matcher(all), here = new Set(find(body).map((m) => m.id)), have = new Set(items.filter((i) => i.kind === "episode" && i.included).map((i) => i.id)); let left = 60_000;
      const past = [...order(work.id).values()].filter((p) => p.ord < place!.ord && !p.deleted && !have.has(p.id)).map((p) => { const t = episode(work.id, p.id); return { p, t, n: new Set(find(t.content_text).map((m) => m.id).filter((id) => here.has(id))).size }; }).filter((x) => x.n).sort((x, y) => y.n - x.n || y.p.ord - x.p.ord).slice(0, 8);
      for (const x of past) { const ok = x.t.content_text.length <= left; if (ok) { left -= x.t.content_text.length; more += `${T("앞 회차 원문", x.t.content_text, ` id="${x.p.id}" 제목="${name(x.p)}"`)}\n\n`; } items.push({ kind: "episode", id: x.p.id, label: `${name(x.p)} 원문`, included: ok, version: x.t.version, ...(ok ? {} : { reason: "분량 초과" }) }); }
      more += `앞 회차 ID:\n${[...order(work.id).values()].filter((p) => p.ord < place!.ord && !p.deleted).map((p) => `${name(p)} [${p.id}]`).join("\n") || "(없음)"}\n\n`;
      const fine = db().prepare("SELECT quote, evidence, decision_note FROM consistency_findings WHERE episode_id=? AND status='intended'").all(e!.id) as { quote: string; evidence: string; decision_note: string }[];
      if (fine.length) more += `${T("의도한 것", fine.map((f) => `- "${f.quote}" ↔ ${f.evidence}${f.decision_note ? ` (작가: ${f.decision_note})` : ""}`).join("\n"))}\n\n`;
      maxOutput = 24_000;
    }
    if (b.task === "summarize") more = `등록된 복선:\n${foreshadows(work.id).filter((f) => f.status !== "resolved" && f.status !== "dropped").map((f) => `- ${f.title} [${f.id}] ${f.detail}`).join("\n") || "(없음)"}\n\n`;
    const label = { summarize: "정리할 회차", check: "점검할 회차", review: "읽을 회차" }[b.task], req = { summarize: "이 회차를 정리한다.", check: "이 회차에서 충돌을 찾는다. 없으면 findings를 비운다.", review: "이 회차를 평가한다." }[b.task];
    parts.push({ text: `${c.variable}\n\n${more}${T(label, body, ` 제목="${name(place!)}"`)}\n\n${T("요청", req)}`.trim() }); items.push({ kind: "episode", id: e!.id, label: `${name(place!)} 전체 원문`, included: true, version: e!.version });
    Object.assign(meta, { version: e!.version });
  } else if (b.task === "style") {
    const eps = b.episodeIds.map((id) => episode(work.id, id)), text = [b.sample, ...eps.map((x) => x.content_text)].filter((t) => t.trim()).join("\n\n***\n\n").slice(0, 60_000);
    if (text.length < 500) throw bad("문체를 뽑으려면 표본이 500자 이상 필요합니다.");
    items = [...(b.sample ? [{ kind: "text" as const, label: "붙여 넣은 표본", included: true }] : []), ...eps.map((x) => ({ kind: "episode" as const, id: x.id, label: name(order(work.id).get(x.id)!), included: true, version: x.version }))];
    parts.push({ text: `${T("글 표본", text)}\n\n${T("요청", "이 표본의 문체 지침을 쓴다.")}` });
  } else if (b.task === "research") {
    // 웹 페이지가 AI를 속일 수 있으므로 원고와 작품 도구는 주지 않는다.
    web = 5; maxOutput = 12_000; meta.question = b.question; items = [{ kind: "text", label: "질문과 짧은 배경만 보냄. 원고와 설정은 보내지 않음", included: true }];
    parts.push({ text: `${b.background ? `${T("배경", b.background)}\n\n` : ""}${T("요청", b.question)}` });
  } else if (b.task === "ask_notes") {
    const rows = [...new Set(b.noteIds)].map((id) => { const n = db().prepare("SELECT id,title,body FROM notes WHERE id=? AND work_id=?").get(id, work.id) as { id: string; title: string; body: string } | undefined; if (!n) throw notFound(); return n; }); let left = 120_000, text = "";
    for (const n of rows) { const src = (db().prepare("SELECT title,cited_text FROM note_sources WHERE note_id=?").all(n.id) as { title: string; cited_text: string }[]).map((s) => s.cited_text).filter(Boolean).join("\n"), t = [n.body, src].filter(Boolean).join("\n"), ok = !!t.trim() && t.length <= left; if (ok) { left -= t.length; text += `${T("자료", t, ` id="${n.id}" 제목="${n.title}"`)}\n\n`; } items.push({ kind: "note", id: n.id, label: n.title, included: ok, ...(ok ? {} : { reason: t.trim() ? "분량 초과" : "읽을 글이 없음" }) }); }
    if (!text) throw bad("고른 자료에 읽을 수 있는 글이 없습니다."); parts.push({ text: `${text}${T("요청", b.question)}` }); meta.question = b.question;
  } else if (b.task === "chat") {
    const c = db().prepare("SELECT id FROM chats WHERE id=? AND work_id=?").get(b.chatId, work.id); if (!c && b.chatId) throw notFound();
    if (db().prepare("SELECT 1 FROM ai_runs r JOIN chat_messages m ON m.run_id=r.id WHERE m.chat_id=? AND r.status IN ('queued','running')").get(b.chatId)) throw new HttpError(409, "busy", "앞 질문에 답하는 중입니다.");
    const last = db().prepare("SELECT m.segment, r.provider, r.model, r.prompt_version AS v, r.connection_id AS conn FROM chat_messages m JOIN ai_runs r ON r.id=m.run_id WHERE m.chat_id=? AND m.provider_json IS NOT NULL ORDER BY m.id DESC LIMIT 1").get(b.chatId) as { segment: number; provider: string; model: string; v: string; conn: string | null } | undefined;
    const keep = !!last && last.provider === model.provider && last.model === model.id && last.v === versionOf(model) && last.conn === (model.conn ?? null), segment = last ? last.segment + (keep ? 0 : 1) : 1;
    if (keep) history = chatHistory(b.chatId, segment);
    let text = "";
    if (!keep) {
      const all = entries(work.id); text = `${workInfo(work)}\n\n${T("회차 목록", [...order(work.id).values()].filter((p) => !p.deleted).map((p) => `${name(p)} [${p.id}]`).join("\n"))}\n\n${T("설정 목록", all.map((x) => `${x.name} [${x.id}]${x.pinned ? ` ${x.description}` : ""}`).join("\n") || "(없음)")}\n\n`;
      const old = db().prepare("SELECT role,text FROM chat_messages WHERE chat_id=? AND text<>'' ORDER BY id DESC LIMIT 20").all(b.chatId) as { role: string; text: string }[];
      if (old.length) text += `${T("앞서 나눈 대화(다른 모델에서 옮김)", old.reverse().map((m) => `${m.role === "user" ? "작가" : "도우미"}: ${m.text}`).join("\n").slice(-20_000))}\n\n`;
    }
    items = [{ kind: "work", label: "작품 정보, 회차 목록, 설정 목록", included: true }, ...(history.length ? [{ kind: "text" as const, label: "앞선 대화", included: true }] : [])];
    if (place) { text += `지금 보는 회차: ${name(place)} [${place.id}]\n\n`; items.push({ kind: "episode", id: place.id, label: `지금 보는 회차 ${name(place)}(제목만)`, included: true }); }
    if (b.selection) { text += `${T("작가가 고른 문장", b.selection)}\n\n`; items.push({ kind: "text", label: "고른 문장", included: true }); }
    parts.push({ text: `${text}${T("요청", b.text)}` }); maxSteps = CHAT_STEPS; Object.assign(meta, { chatId: b.chatId, segment, text: b.text });
  }
  const input: RunInput = { effort: spec.effort, system: spec.system, parts, maxOutput, maxSteps, web, meta };
  const chat = b.task === "chat", bound = inputBound({ system: spec.system, history, parts: parts as { text: string }[], tools: chat ? CHAT_TOOLS : undefined, schema: schemaOf(b.task, meta) });
  // 대화는 도구로 더 읽을 몫까지 예약한다. 그 몫을 넘기면 작업자가 다음 요청을 보내지 않는다.
  return pin(work, { task: b.task, model, input, items, episodeId: e?.id ?? null, reserve: worst(model, bound, maxOutput, web) + (chat ? worst(model, bound + 60_000, maxOutput) : 0) });
}
export function start(user: User, work: Work, p: Prepared): string {
  return db().transaction(() => {
    const id = reserve(user, { workId: work.id, episodeId: p.episodeId, task: p.task, provider: p.model.provider, model: p.model.id, promptVersion: versionOf(p.model), input: p.input, context: p.items, reserve: p.reserve, connection: p.model.conn });
    if (p.task === "chat") { const m = p.input.meta as { chatId: string; segment: number; text: string }, now = Date.now(); db().prepare("INSERT INTO chat_messages(id,chat_id,run_id,segment,role,text,created_at) VALUES(?,?,?,?,'user',?,?)").run(newId(), m.chatId, id, m.segment, m.text, now); db().prepare("UPDATE chats SET updated_at=?, title=CASE WHEN title='' THEN ? ELSE title END WHERE id=?").run(now, m.text.replace(/\s+/g, " ").slice(0, 40), m.chatId); }
    return id;
  }).immediate();
}

const flat = (t: string) => t.replace(/\s+/g, " ").trim();
export const hasQuote = (text: string, q: string) => flat(q).length >= 2 && flat(text).includes(flat(q));
const strip = (t: string) => t.replace(/^\s*\n/, "").trimEnd();
const arrOf = (v: unknown) => (Array.isArray(v) ? (v as Record<string, unknown>[]) : []);
const str = (v: unknown) => (typeof v === "string" ? nfc(v).trim() : "");

/** 받은 답을 제안과 결과로 바꾼다. 근거가 원고에 없는 항목은 여기서 버린다. 호출한 쪽의 트랜잭션 안에서 돈다. */
export function finish(run: Run, input: RunInput, r: Reply, x: { refs: Item[]; drafts: Draft[] }): object {
  const work = run.work_id!, meta = input.meta as Record<string, never>, cut = r.stop === "length" ? { truncated: true } : {}, put = (d: Draft) => insert(run.id, work, d);
  if (run.task === "chat") {
    const refs = x.refs; for (const d of x.drafts) put(d);
    db().prepare("INSERT INTO chat_messages(id,chat_id,run_id,segment,role,text,provider_json,created_at) VALUES(?,?,?,?,'assistant',?,?,?)").run(newId(), meta.chatId, run.id, meta.segment, r.text, JSON.stringify(r.native), Date.now());
    return { refs, ...cut };
  }
  if (run.task === "research") return { segments: r.segments, question: meta.question, ...cut };
  if (run.task === "style") return { guide: strip(r.text), ...cut };
  const e = run.episode_id ? episode(work, run.episode_id, true) : undefined;
  if (run.task === "synopsis") { const summary = nfc(r.text).trim(); if (summary) put({ kind: "summary", target: e!.id, base: meta.version, original: e!.summary, value: { summary } }); return cut; }
  if (run.task === "draft" || run.task === "continue") {
    // 원고는 만드는 동안 바뀌었을 수 있다. 제안에는 요청했을 때의 원고를 기준으로 적는다.
    const before = (input.meta as { before?: string }).before ?? "", at = meta.at as number; let text = strip(r.text);
    const lineEnd = before && !before.endsWith("\n") && (run.task === "draft" || /[.!?…。"”'’」』)\]]\s*$/.test(before));
    if (lineEnd) text = `\n${text}`;
    if (text.trim()) put({ kind: "episode", target: e!.id, base: meta.version, original: "", value: { text, from: at, to: at, before: before.slice(-60), after: (input.meta as { after?: string }).after ?? "" } });
    return cut;
  }
  if (run.task === "revise") { const m = input.meta as { from: number; to: number; version: number; original: string; before: string; after: string }; if (r.text.trim()) put({ kind: "episode", target: e!.id, base: m.version, original: m.original, value: { text: strip(r.text), from: m.from, to: m.to, before: m.before, after: m.after } }); return cut; }
  const j = (r.json ?? {}) as Record<string, unknown>;
  if (run.task === "summarize") {
    const text = (input.meta as { body: string }).body, all = entries(work), names = new Set(all.flatMap((a) => [a.name, ...a.aliases])); let dropped = 0; const ok = (q: unknown) => { const y = hasQuote(text, str(q)); if (!y) dropped++; return y; };
    if (str(j.summary)) put({ kind: "summary", target: e!.id, base: meta.version, original: e!.summary, value: { summary: str(j.summary) } });
    for (const n of arrOf(j.entries)) { if (!ok(n.quote) || names.has(str(n.name))) continue; const v = entrySchema.safeParse({ kind: n.kind, name: n.name, aliases: n.aliases, description: n.description }); if (v.success) put({ kind: "bible", value: { entry: v.data, quote: str(n.quote) } }); }
    for (const f of arrOf(j.facts)) { const t = all.find((a) => a.id === f.entry_id); if (t && str(f.body) && ok(f.quote)) put({ kind: "bible", target: t.id, base: t.version, value: { fact: { body: str(f.body), from: e!.id, secret: false }, quote: str(f.quote) } }); else if (!t) dropped++; }
    const seeds = foreshadows(work);
    for (const f of arrOf(j.foreshadows)) { if (!ok(f.quote)) continue; const t = seeds.find((s) => s.id === f.foreshadow_id); if (t) put({ kind: "foreshadow", target: t.id, value: { title: t.title, resolved: e!.id, quote: str(f.quote) } }); else if (str(f.title)) put({ kind: "foreshadow", value: { title: str(f.title).slice(0, 300), detail: str(f.detail), status: "planted", planted: e!.id, due: null, resolved: null, quote: str(f.quote) } }); }
    return { dropped, ...cut };
  }
  if (run.task === "check") {
    const text = (input.meta as { body: string }).body, all = new Map(entries(work).map((a) => [a.id, a])), ord = order(work); let dropped = 0, kept = 0, intended = 0;
    db().prepare("DELETE FROM consistency_findings WHERE episode_id=? AND status='open'").run(e!.id);
    const known = db().prepare("SELECT quote, entry_id, source_episode_id, entry_version, evidence FROM consistency_findings WHERE episode_id=? AND status='intended'").all(e!.id) as { quote: string; entry_id: string | null; source_episode_id: string | null; entry_version: number | null; evidence: string }[];
    for (const f of arrOf(j.findings)) {
      const q = str(f.quote), ent = all.get(f.entry_id as string), src = ord.get(f.source_episode_id as string), ev = str(f.evidence);
      const past = src && src.ord < ord.get(e!.id)!.ord && hasQuote(episode(work, src.id, true).content_text, ev) ? src : undefined;
      if (!hasQuote(text, q) || (!ent && !past)) { dropped++; continue; }
      if (known.some((k) => flat(k.quote) === flat(q) && (ent ? k.entry_id === ent.id && k.entry_version === ent.version : k.source_episode_id === past!.id && flat(k.evidence) === flat(ev)))) { intended++; continue; }
      db().prepare("INSERT INTO consistency_findings(id,work_id,episode_id,entry_id,source_episode_id,episode_version,entry_version,quote,evidence,reason,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)").run(newId(), work, e!.id, ent?.id ?? null, ent ? null : past!.id, meta.version, ent?.version ?? null, q, ev, str(f.reason), Date.now()); kept++;
    }
    return { found: kept, dropped, intended, scope: (JSON.parse(run.context_json) as Item[]).filter((i) => i.kind === "bible" || i.kind === "episode" || i.kind === "summary"), ...cut };
  }
  if (run.task === "review") { const text = (input.meta as { body: string }).body; return { ...j, aspects: arrOf(j.aspects).map((a) => ({ ...a, quotes: (Array.isArray(a.quotes) ? a.quotes : []).filter((q) => hasQuote(text, str(q))) })), ...cut }; }
  if (run.task === "ask_notes") {
    const docs = input.parts.map((p) => ("text" in p ? p.text : "")).join(""); const answers = arrOf(j.answers).map((a) => { const body = docs.match(new RegExp(`<자료 id="${str(a.note_id).replace(/[^\w-]/g, "")}"[^\n]*\n([\\s\\S]*?)\n</자료>`))?.[1] ?? ""; return { text: str(a.text), noteId: str(a.note_id), quote: str(a.quote), ok: !!body && hasQuote(body, str(a.quote)) }; });
    return { question: meta.question, answers: answers.filter((a) => a.ok).map(({ ok: _, ...a }) => a), dropped: answers.filter((a) => !a.ok).length, missing: str(j.missing), ...cut };
  }
  if (run.task === "image_compare") { const ids = new Map(entries(work).map((x) => [x.id, x.name])); return { assetId: meta.assetId, items: arrOf(j.items).filter((i) => ids.has(i.entry_id as string)).map((i) => ({ entryId: i.entry_id, name: ids.get(i.entry_id as string), trait: str(i.trait), result: i.result, note: str(i.note) })), ...cut }; }
  return { ...j, ...cut };
}
/** 요청 시점의 원고 조각을 함께 남긴다. 만드는 동안 원고가 바뀌어도 제안의 기준이 흔들리지 않는다. */
function pin(work: Work, p: Prepared) {
  const m = p.input.meta; if (!p.episodeId) return p; const t = episode(work.id, p.episodeId).content_text;
  if (p.task === "draft" || p.task === "continue") Object.assign(m, { before: t.slice(0, m.at as number).slice(-60), after: t.slice(m.at as number, (m.at as number) + 60) });
  if (p.task === "revise") { const d = textChange(p.episodeId, 0, t, m.from as number, m.to as number, ""); Object.assign(m, { original: d.original, before: (d.value as { before: string }).before, after: (d.value as { after: string }).after }); }
  if (p.task === "summarize" || p.task === "check" || p.task === "review") m.body = t;
  return p;
}
