import { z } from "zod";
import { db, newId } from "./db.ts";
import { bad, HttpError, nfc, notFound } from "./http.ts";
import { episode, order, type Place } from "./manuscript.ts";
import { matcher } from "../shared/mentions.ts";

export const KINDS = ["character", "place", "faction", "item", "term", "event", "rule"] as const;
export const KIND_NAME: Record<(typeof KINDS)[number], string> = { character: "인물", place: "장소", faction: "세력", item: "사물", term: "용어", event: "사건", rule: "세계 규칙" };
const text = (n: number) => z.string().max(n).transform(nfc);
const epRef = z.string().nullable().default(null);
export const factSchema = z.object({ id: z.string().optional(), body: text(4000).pipe(z.string().trim().min(1)), from: epRef, until: epRef, secret: z.boolean().default(false) });
export const lookSchema = z.object({ id: z.string().optional(), name: text(200).pipe(z.string().trim().min(1)), detail: text(4000).default(""), from: epRef, until: epRef });
export const entrySchema = z.object({
  kind: z.enum(KINDS), name: text(200).pipe(z.string().trim().min(1, "이름을 입력하세요.")), aliases: z.array(text(200)).max(50).default([]),
  description: text(20000).default(""), appearance: text(4000).default(""), pinned: z.boolean().default(false),
  storyOrder: z.number().nullable().default(null), storyDate: text(200).nullable().default(null), reveal: epRef,
  facts: z.array(factSchema).max(500).default([]), relations: z.array(z.object({ to: z.string(), label: text(200) })).max(200).default([]), looks: z.array(lookSchema).max(100).default([]),
});
export type EntryInput = z.output<typeof entrySchema>;
export type Fact = { id: string; body: string; from: string | null; until: string | null; secret: boolean };
export type Look = { id: string; name: string; detail: string; from: string | null; until: string | null; version: number };
export type Entry = Omit<EntryInput, "facts" | "looks"> & { id: string; version: number; updatedAt: number; facts: Fact[]; looks: Look[] };

type Row = { id: string; kind: EntryInput["kind"]; name: string; aliases_json: string; description: string; appearance: string; pinned: number; story_order: number | null; story_date: string | null; reveal_episode_id: string | null; version: number; updated_at: number };
export function entries(workId: string, id?: string): Entry[] {
  const all = <T>(sql: string) => db().prepare(sql).all(...(id ? [workId, id] : [workId])) as T[];
  const rows = all<Row>(`SELECT * FROM bible_entries WHERE work_id=? ${id ? "AND id=?" : ""} ORDER BY kind, name, id`), w = id ? "AND entry_id=?" : "";
  const facts = Map.groupBy(all<Fact & { entry: string }>(`SELECT id, entry_id AS entry, body, from_episode_id AS "from", until_episode_id AS "until", secret FROM bible_facts WHERE work_id=? ${w} ORDER BY id`), (f) => f.entry);
  const looks = Map.groupBy(all<Look & { entry: string }>(`SELECT id, entry_id AS entry, name, detail, from_episode_id AS "from", until_episode_id AS "until", version FROM entry_looks WHERE work_id=? ${w} ORDER BY id`), (l) => l.entry);
  const rel = Map.groupBy(all<{ entry: string; to: string; label: string }>(`SELECT from_entry_id AS entry, to_entry_id AS "to", label FROM bible_relations WHERE work_id=? ${id ? "AND from_entry_id=?" : ""} ORDER BY id`), (r) => r.entry);
  return rows.map((r) => ({
    id: r.id, kind: r.kind, name: r.name, aliases: JSON.parse(r.aliases_json) as string[], description: r.description, appearance: r.appearance, pinned: !!r.pinned,
    storyOrder: r.story_order, storyDate: r.story_date, reveal: r.reveal_episode_id, version: r.version, updatedAt: r.updated_at,
    facts: (facts.get(r.id) ?? []).map(({ entry: _, ...f }) => ({ ...f, secret: !!f.secret })), looks: (looks.get(r.id) ?? []).map(({ entry: _, ...l }) => l),
    relations: (rel.get(r.id) ?? []).map(({ to, label }) => ({ to, label })),
  }));
}
export function entry(workId: string, id: string): Entry { const e = entries(workId, id)[0]; if (!e) throw notFound(); return e; }

function checkRefs(workId: string, self: string, b: EntryInput) {
  const eps = order(workId);
  for (const x of [b.reveal, ...b.facts.flatMap((f) => [f.from, f.until]), ...b.looks.flatMap((l) => [l.from, l.until])]) if (x && !eps.has(x)) throw bad("없는 회차를 골랐습니다.");
  for (const r of [...b.facts, ...b.looks]) if (r.from && r.until && eps.get(r.from)!.ord > eps.get(r.until)!.ord) throw bad("끝나는 회차가 시작하는 회차보다 앞에 있습니다.");
  for (const r of b.relations) if (r.to === self || !db().prepare("SELECT 1 FROM bible_entries WHERE id=? AND work_id=?").get(r.to, workId)) throw bad("관계를 맺을 항목을 확인하세요.");
}
function writeChildren(workId: string, id: string, b: EntryInput, old?: Entry) {
  db().prepare("DELETE FROM bible_facts WHERE entry_id=?").run(id);
  for (const f of b.facts) db().prepare("INSERT INTO bible_facts(id,work_id,entry_id,body,from_episode_id,until_episode_id,secret) VALUES(?,?,?,?,?,?,?)").run(old?.facts.some((o) => o.id === f.id) ? f.id! : newId(), workId, id, f.body, f.from, f.until, f.secret ? 1 : 0);
  db().prepare("DELETE FROM bible_relations WHERE from_entry_id=?").run(id);
  for (const r of b.relations) db().prepare("INSERT INTO bible_relations(id,work_id,from_entry_id,to_entry_id,label) VALUES(?,?,?,?,?)").run(newId(), workId, id, r.to, r.label);
  const keep = new Set(b.looks.map((l) => l.id));
  for (const o of old?.looks ?? []) if (!keep.has(o.id)) { db().prepare("DELETE FROM asset_links WHERE work_id=? AND target_kind='look' AND target_id=?").run(workId, o.id); db().prepare("DELETE FROM entry_looks WHERE id=?").run(o.id); }
  for (const l of b.looks) {
    const o = old?.looks.find((x) => x.id === l.id);
    // 그림에 영향을 주는 내용이 바뀔 때만 버전을 올린다.
    if (o) db().prepare("UPDATE entry_looks SET name=?, detail=?, from_episode_id=?, until_episode_id=?, version=version+? WHERE id=?").run(l.name, l.detail, l.from, l.until, l.detail !== o.detail ? 1 : 0, o.id);
    else db().prepare("INSERT INTO entry_looks(id,work_id,entry_id,name,detail,from_episode_id,until_episode_id) VALUES(?,?,?,?,?,?,?)").run(newId(), workId, id, l.name, l.detail, l.from, l.until);
  }
}
const cols = (b: EntryInput) => [b.kind, b.name, JSON.stringify([...new Set(b.aliases.map((a) => a.trim()).filter((a) => a && a !== b.name))]), b.description, b.appearance, b.pinned ? 1 : 0, b.storyOrder, b.storyDate, b.reveal];

export function createEntry(workId: string, b: EntryInput): string {
  return db().transaction(() => {
    const id = newId(), now = Date.now(); checkRefs(workId, id, b);
    db().prepare("INSERT INTO bible_entries(id,work_id,kind,name,aliases_json,description,appearance,pinned,story_order,story_date,reveal_episode_id,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)").run(id, workId, ...cols(b), now, now);
    writeChildren(workId, id, b); return id;
  }).immediate();
}
/** 고치기 전 내용을 사실, 관계, 모습까지 묶어 남기고 버전을 올린다. */
export function updateEntry(workId: string, id: string, version: number, b: EntryInput, note = "") {
  return db().transaction(() => {
    const old = entry(workId, id);
    if (old.version !== version) throw new HttpError(409, "conflict", "다른 곳에서 먼저 고친 설정입니다. 다시 불러온 뒤 고치세요.");
    checkRefs(workId, id, b);
    const now = Date.now();
    db().prepare("INSERT INTO bible_revisions(id,work_id,entry_id,entry_version,snapshot_json,note,created_at) VALUES(?,?,?,?,?,?,?)").run(newId(), workId, id, old.version, JSON.stringify(old), note, now);
    db().prepare("UPDATE bible_entries SET kind=?,name=?,aliases_json=?,description=?,appearance=?,pinned=?,story_order=?,story_date=?,reveal_episode_id=?,version=version+1,updated_at=? WHERE id=?").run(...cols(b), now, id);
    writeChildren(workId, id, b, old);
    // 이름을 바꿨어도 옛 이름이 남은 회차까지 찾는다.
    return { version: version + 1, episodes: appearances(workId, [{ id, name: old.name, aliases: [...old.aliases, b.name, ...b.aliases] }]).get(id) ?? [] };
  }).immediate();
}

const excluded = (workId: string) => new Set((db().prepare("SELECT episode_id||'/'||entry_id FROM mention_exclusions WHERE work_id=?").pluck().all(workId)) as string[]);
export function appearances(workId: string, list: { id: string; name: string; aliases: string[] }[]): Map<string, Place[]> {
  const find = matcher(list), skip = excluded(workId), ord = order(workId), out = new Map<string, Place[]>();
  const rows = db().prepare("SELECT id, content_text AS t FROM episodes WHERE work_id=? AND deleted_at IS NULL").all(workId) as { id: string; t: string }[];
  for (const r of rows.sort((a, b) => ord.get(a.id)!.ord - ord.get(b.id)!.ord)) for (const id of new Set(find(r.t).map((m) => m.id))) if (!skip.has(`${r.id}/${id}`)) out.set(id, [...(out.get(id) ?? []), ord.get(r.id)!]);
  return out;
}

/** 그 회차 시점에 유효한 범위인지 본다. */
export function valid(ord: Map<string, Place>, at: number, r: { from: string | null; until: string | null }) {
  return (!r.from || (ord.get(r.from)?.ord ?? Infinity) <= at) && (!r.until || (ord.get(r.until)?.ord ?? -1) >= at);
}
export type EntryAt = Pick<Entry, "id" | "kind" | "name" | "aliases" | "description" | "appearance" | "pinned" | "storyDate" | "storyOrder" | "version"> & { hidden: boolean; facts: Fact[]; look: Look | null };
/** 설정을 회차 시점의 내용으로 자른다. 아직 오지 않은 사실은 아예 빠진다. */
export function at(ord: Map<string, Place>, episodeId: string, e: Entry): EntryAt {
  const now = ord.get(episodeId)!.ord;
  return { id: e.id, kind: e.kind, name: e.name, aliases: e.aliases, description: e.description, appearance: e.appearance, pinned: e.pinned, storyDate: e.storyDate, storyOrder: e.storyOrder, version: e.version,
    hidden: !!e.reveal && (ord.get(e.reveal)?.ord ?? Infinity) > now, facts: e.facts.filter((f) => valid(ord, now, f)),
    look: e.looks.filter((l) => valid(ord, now, l)).sort((a, b) => (b.from ? ord.get(b.from)!.ord : -1) - (a.from ? ord.get(a.from)!.ord : -1))[0] ?? null };
}
/** 지금 회차에 이름이 나온 설정. 원고 옆 참고 창과 AI 맥락이 같은 함수를 쓴다. */
export function mentioned(workId: string, episodeId: string, extra = ""): { found: Set<string>; all: Entry[] } {
  const e = episode(workId, episodeId), all = entries(workId), skip = excluded(workId);
  return { all, found: new Set(matcher(all)(`${e.content_text}\n${extra}`).map((m) => m.id).filter((id) => !skip.has(`${episodeId}/${id}`))) };
}

export type Foreshadow = { id: string; title: string; detail: string; status: "planned" | "planted" | "resolved" | "dropped"; planted: string | null; due: string | null; resolved: string | null; late: boolean };
export function foreshadows(workId: string): Foreshadow[] {
  const ord = order(workId), progress = Math.max(-1, ...(db().prepare("SELECT id FROM episodes WHERE work_id=? AND deleted_at IS NULL AND content_text<>''").pluck().all(workId) as string[]).map((id) => ord.get(id)!.ord));
  const done = new Set(db().prepare("SELECT id FROM episodes WHERE work_id=? AND status='done'").pluck().all(workId));
  return (db().prepare("SELECT id,title,detail,status,planted_episode_id AS planted,due_episode_id AS due,resolved_episode_id AS resolved FROM foreshadows WHERE work_id=? ORDER BY id").all(workId) as Omit<Foreshadow, "late">[])
    .map((f) => ({ ...f, late: (f.status === "planned" || f.status === "planted") && !!f.due && (ord.get(f.due)!.ord < progress || done.has(f.due)) }));
}
export const foreshadowSchema = z.object({ title: text(300).pipe(z.string().trim().min(1, "복선 이름을 입력하세요.")), detail: text(5000).default(""), status: z.enum(["planned", "planted", "resolved", "dropped"]).default("planned"), planted: epRef, due: epRef, resolved: epRef });
export function writeForeshadow(workId: string, b: z.output<typeof foreshadowSchema>, id?: string): string {
  const eps = order(workId);
  for (const x of [b.planted, b.due, b.resolved]) if (x && !eps.has(x)) throw bad("없는 회차를 골랐습니다.");
  const v = [b.title, b.detail, b.status, b.planted, b.due, b.resolved];
  if (id) { if (!db().prepare("UPDATE foreshadows SET title=?,detail=?,status=?,planted_episode_id=?,due_episode_id=?,resolved_episode_id=? WHERE id=? AND work_id=?").run(...v, id, workId).changes) throw notFound(); return id; }
  const n = newId(); db().prepare("INSERT INTO foreshadows(title,detail,status,planted_episode_id,due_episode_id,resolved_episode_id,id,work_id) VALUES(?,?,?,?,?,?,?,?)").run(...v, n, workId); return n;
}
