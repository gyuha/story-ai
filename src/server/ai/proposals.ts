import { z } from "zod";
import { db, newId } from "../db.ts";
import { bad, HttpError, nfc, notFound } from "../http.ts";
import { createEntry, entry, entrySchema, updateEntry, writeForeshadow, foreshadowSchema, foreshadows } from "../bible.ts";
import { episode, order, save } from "../manuscript.ts";
import { count, replaceRange, type Doc } from "../../shared/doc.ts";

const AROUND = 60;
export const shapes = {
  episode: z.object({ text: z.string().max(200_000).transform(nfc), from: z.number().int(), to: z.number().int(), before: z.string().default(""), after: z.string().default("") }),
  entry: z.object({ entry: entrySchema, quote: z.string().default("") }),
  fact: z.object({ fact: z.object({ body: z.string().trim().min(1).max(4000).transform(nfc), from: z.string().nullable(), secret: z.boolean().default(false) }), quote: z.string().default("") }),
  plot: z.object({ outline: z.array(z.string().max(4000).transform(nfc)).max(100) }),
  foreshadow: foreshadowSchema.extend({ quote: z.string().default("") }),
  resolve: z.object({ resolved: z.string(), quote: z.string().default("") }),
  summary: z.object({ summary: z.string().trim().min(1).max(10_000).transform(nfc) }),
};
export type Draft = { kind: "episode" | "bible" | "plot" | "foreshadow" | "summary"; target?: string | null; base?: number | null; original?: string; value: object };
type Row = { id: string; run_id: string; work_id: string; target_kind: Draft["kind"]; target_id: string | null; base_version: number | null; original_text: string; proposed_json: string; status: string; accepted_chars: number | null; created_at: number; decided_at: number | null };

export function insert(runId: string, workId: string, d: Draft) {
  const id = newId();
  db().prepare("INSERT INTO proposals(id,run_id,work_id,target_kind,target_id,base_version,original_text,proposed_json,created_at) VALUES(?,?,?,?,?,?,?,?,?)").run(id, runId, workId, d.kind, d.target ?? null, d.base ?? null, d.original ?? "", JSON.stringify(d.value), Date.now());
  return id;
}
/** 원고 제안은 앞뒤 글도 함께 기억해, 원고가 바뀐 뒤 엉뚱한 자리에 들어가지 않게 한다. */
export const textChange = (episodeId: string, version: number, body: string, from: number, to: number, text: string): Draft =>
  ({ kind: "episode", target: episodeId, base: version, original: body.slice(from, to), value: { text, from, to, before: body.slice(Math.max(0, from - AROUND), from), after: body.slice(to, to + AROUND) } });
export const viewProposal = (r: Row) => ({ id: r.id, runId: r.run_id, kind: r.target_kind, target: r.target_id, base: r.base_version, original: r.original_text, value: JSON.parse(r.proposed_json), status: r.status, createdAt: r.created_at });
export const proposals = (workId: string, where = "", ...a: unknown[]) => (db().prepare(`SELECT * FROM proposals WHERE work_id=? ${where} ORDER BY id`).all(workId, ...a) as Row[]).map(viewProposal);

type Decide = { accept: boolean; value?: unknown; version?: number; place?: { from: number; to: number } };
/** 반영과 상태 변경을 한 트랜잭션에서 한다. 반영에 실패하면 제안은 그대로 남는다. */
export function decide(workId: string, id: string, d: Decide) {
  return db().transaction(() => {
    const r = db().prepare("SELECT * FROM proposals WHERE id=? AND work_id=?").get(id, workId) as Row | undefined;
    if (!r) throw notFound();
    if (r.status !== "pending") throw new HttpError(409, "decided", "이미 처리한 제안입니다.");
    const end = (status: string, chars: number | null = null) => db().prepare("UPDATE proposals SET status=?, accepted_chars=?, decided_at=? WHERE id=?").run(status, chars, Date.now(), id);
    if (!d.accept) { end("rejected"); return { status: "rejected" }; }
    const old = JSON.parse(r.proposed_json), merged = d.value && typeof d.value === "object" ? { ...old, ...d.value } : old;
    const read = <S extends z.ZodType>(s: S): z.output<S> => { const v = s.safeParse(merged); if (!v.success) throw bad(v.error.issues[0].message); return v.data; };
    let chars = 0, out: object = {}, edited = false;
    if (r.target_kind === "episode") {
      const v = read(shapes.episode), e = episode(workId, r.target_id!), body = e.content_text;
      let { from, to } = old as { from: number; to: number };
      // 바꿀 글이 있으면 그 글이 제자리에 있는지, 끼워 넣기면 앞뒤 글이 그대로인지 본다.
      const same = e.version === r.base_version || (r.original_text ? body.slice(from, to) === r.original_text : body.slice(Math.max(0, from - AROUND), from) === old.before && body.slice(to, to + AROUND) === old.after);
      if (d.place) { ({ from, to } = d.place); if (from < 0 || to < from || to > body.length) throw bad("넣을 자리가 올바르지 않습니다."); }
      else if (!same) throw new HttpError(409, "target_changed", "제안을 만든 뒤 원문이 바뀌었습니다. 넣을 자리를 다시 고르세요.", { original: r.original_text });
      const s = save(workId, e.id, d.version ?? e.version, replaceRange(JSON.parse(e.content_json) as Doc, from, to, v.text), { reason: "before_ai", batch: r.run_id });
      const now = episode(workId, e.id); out = { version: s.version, doc: JSON.parse(now.content_json), revision: s.revision, at: { from, to: from + v.text.length } }; chars = count(v.text).all; edited = v.text !== old.text;
    } else if (r.target_kind === "bible" && r.target_id) {
      const v = read(shapes.fact), e = entry(workId, r.target_id); if (v.fact.from && !order(workId).has(v.fact.from)) v.fact.from = null;
      out = updateEntry(workId, e.id, e.version, { ...e, facts: [...e.facts, { ...v.fact, until: null }] }, "AI 제안 수락"); chars = count(v.fact.body).all; edited = v.fact.body !== old.fact.body;
    } else if (r.target_kind === "bible") {
      const v = read(shapes.entry); out = { id: createEntry(workId, v.entry) }; chars = count(v.entry.description).all; edited = JSON.stringify(v.entry) !== JSON.stringify(entrySchema.parse(old.entry));
    } else if (r.target_kind === "plot") {
      const v = read(shapes.plot), e = episode(workId, r.target_id!);
      db().prepare("UPDATE episodes SET outline_json=?, updated_at=? WHERE id=?").run(JSON.stringify(v.outline), Date.now(), e.id); chars = count(v.outline.join("\n")).all; edited = JSON.stringify(v.outline) !== JSON.stringify(old.outline);
    } else if (r.target_kind === "summary") {
      const v = read(shapes.summary), e = episode(workId, r.target_id!);
      db().prepare("UPDATE episodes SET summary=?, summary_version=? WHERE id=?").run(v.summary, r.base_version, e.id); chars = count(v.summary).all; edited = v.summary !== old.summary;
    } else if (r.target_id) {
      const v = read(shapes.resolve), f = foreshadows(workId).find((x) => x.id === r.target_id); if (!f) throw notFound();
      writeForeshadow(workId, { ...f, status: "resolved", resolved: v.resolved }, f.id);
    } else { const v = read(shapes.foreshadow); out = { id: writeForeshadow(workId, v) }; chars = count(v.detail).all; edited = v.title !== old.title || v.detail !== old.detail; }
    end(edited ? "edited" : "accepted", chars);
    return { status: edited ? "edited" : "accepted", ...out };
  }).immediate();
}
