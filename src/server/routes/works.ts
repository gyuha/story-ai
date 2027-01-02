import { z } from "zod";
import { db, newId } from "../db.ts";
import { bad, HttpError, notFound, route, nfc, type Work } from "../http.ts";
import { addRevision, episode, order, parseDoc, purgeEpisode, save, view, type Episode, type Reason } from "../manuscript.ts";
import { count, docText, EMPTY, replaceRange, SCENE, type Doc } from "../../shared/doc.ts";

const title = z.string().transform(nfc).pipe(z.string().trim().min(1, "제목을 입력하세요.").max(200));
const long = (max: number) => z.string().max(max).transform(nfc);
export const profileSchema = z.object({
  genre: long(200).default(""), pov: long(200).default(""), style: long(8000).default(""),
  banned: z.array(long(100)).max(200).default([]), goal: z.number().int().min(0).max(100_000).default(5000),
  models: z.record(z.string().max(40), z.string().max(200)).default({}),
});
export type Profile = z.output<typeof profileSchema>;
export const profile = (w: Work): Profile => profileSchema.parse(JSON.parse(w.profile_json));

export function createWork(userId: string, name: string, synopsis = "", prof: object = {}) {
  const id = newId(), vol = newId(), ep = newId(), now = Date.now();
  db().transaction(() => {
    db().prepare("INSERT INTO works(id,owner_id,title,synopsis,profile_json,created_at,updated_at) VALUES(?,?,?,?,?,?,?)").run(id, userId, name, synopsis, JSON.stringify(profileSchema.parse(prof)), now, now);
    db().prepare("INSERT INTO volumes(id,work_id,position,title) VALUES(?,?,1,'1권')").run(vol, id);
    insertEpisode(id, vol, 1, "1화", EMPTY, ep);
  }).immediate();
  return { id, episodeId: ep, volumeId: vol };
}
export function insertEpisode(workId: string, volumeId: string, position: number, name: string, doc: Doc, id = newId()) {
  const text = docText(doc), now = Date.now();
  db().prepare("INSERT INTO episodes(id,work_id,volume_id,position,title,status,content_json,content_text,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)")
    .run(id, workId, volumeId, position, name, text ? "drafting" : "idea", JSON.stringify(doc), text, now, now);
  return id;
}
const lastLine = (t: string) => t.split("\n").filter((l) => l.trim() && l !== SCENE).at(-1)?.slice(-160) ?? "";

route("GET", "/works", {}, ({ user }) =>
  (db().prepare("SELECT * FROM works WHERE owner_id=? AND deleted_at IS NULL ORDER BY updated_at DESC").all(user.id) as Work[]).map((w) => {
    const e = db().prepare("SELECT id,title,content_text,updated_at FROM episodes WHERE work_id=? AND deleted_at IS NULL ORDER BY (content_text<>'') DESC, updated_at DESC LIMIT 1").get(w.id) as Episode | undefined;
    const cover = db().prepare("SELECT asset_id FROM asset_links WHERE work_id=? AND target_kind='work' AND role='cover' LIMIT 1").pluck().get(w.id) as string | undefined;
    return { id: w.id, title: w.title, archived: !!w.archived_at, updatedAt: w.updated_at, cover: cover ?? null,
      episodes: db().prepare("SELECT count(*) FROM episodes WHERE work_id=? AND deleted_at IS NULL AND content_text<>''").pluck().get(w.id),
      last: e ? { id: e.id, no: order(w.id).get(e.id)!.no, title: e.title, line: lastLine(e.content_text), updatedAt: e.updated_at } : null };
  }));
route("POST", "/works", { body: z.object({ title, synopsis: long(5000).default("") }) }, ({ user, body }) => createWork(user.id, body.title, body.synopsis));
route("GET", "/works/:work", {}, ({ work }) => {
  const ord = order(work.id);
  const eps = db().prepare("SELECT * FROM episodes WHERE work_id=? AND deleted_at IS NULL ORDER BY position, id").all(work.id) as Episode[];
  return { id: work.id, title: work.title, synopsis: work.synopsis, archived: !!work.archived_at, profile: profile(work),
    volumes: (db().prepare("SELECT id,title,outline FROM volumes WHERE work_id=? ORDER BY position, id").all(work.id) as { id: string }[]).map((v) => ({
      ...v, episodes: eps.filter((e) => e.volume_id === v.id).map((e) => ({ id: e.id, no: ord.get(e.id)!.no, title: e.title, status: e.status, chars: count(e.content_text).all, version: e.version, hasSummary: !!e.summary, stale: e.summary_version !== null && e.summary_version < e.version })),
    })) };
});
route("PATCH", "/works/:work", { body: z.object({ title: title.optional(), synopsis: long(5000).optional(), profile: profileSchema.optional(), archived: z.boolean().optional() }) }, ({ work, body }) => {
  db().prepare("UPDATE works SET title=?, synopsis=?, profile_json=?, archived_at=?, updated_at=? WHERE id=?").run(body.title ?? work.title, body.synopsis ?? work.synopsis,
    body.profile ? JSON.stringify(body.profile) : work.profile_json, body.archived === undefined ? work.archived_at : body.archived ? Date.now() : null, Date.now(), work.id);
});
route("DELETE", "/works/:work", {}, ({ work }) => { db().prepare("UPDATE works SET deleted_at=? WHERE id=?").run(Date.now(), work.id); });

// 휴지통
route("GET", "/trash", {}, ({ user }) => ({
  works: db().prepare("SELECT id,title,deleted_at AS deletedAt FROM works WHERE owner_id=? AND deleted_at IS NOT NULL ORDER BY deleted_at DESC").all(user.id),
  episodes: db().prepare("SELECT e.id,e.title,e.work_id AS workId,w.title AS work,e.deleted_at AS deletedAt FROM episodes e JOIN works w ON w.id=e.work_id WHERE w.owner_id=? AND w.deleted_at IS NULL AND e.deleted_at IS NOT NULL ORDER BY e.deleted_at DESC").all(user.id),
}));
route("POST", "/works/:work/restore", { trashed: true, body: z.object({}) }, ({ work }) => { db().prepare("UPDATE works SET deleted_at=NULL WHERE id=?").run(work.id); });
route("DELETE", "/works/:work/forever", { trashed: true }, ({ work }) => {
  if (!work.deleted_at) throw bad("먼저 휴지통으로 옮기세요.");
  purgeWork(work.id);
});
export function purgeWork(id: string) {
  db().transaction(() => {
    // 비용 기록은 남기고 원고가 들어 있는 내용만 비운다.
    db().prepare("UPDATE ai_runs SET input_json='{}', context_json='[]', output_text='', result_json=NULL, cancel_requested=1 WHERE work_id=?").run(id);
    db().prepare("DELETE FROM works WHERE id=?").run(id);
  }).immediate();
}

// 권과 순서
route("POST", "/works/:work/volumes", { body: z.object({ title }) }, ({ work, body }) => {
  const id = newId();
  db().prepare("INSERT INTO volumes(id,work_id,position,title) SELECT ?,?,coalesce(max(position),0)+1,? FROM volumes WHERE work_id=?").run(id, work.id, body.title, work.id);
  return { id };
});
route("PATCH", "/works/:work/volumes/:id", { body: z.object({ title: title.optional(), outline: long(10000).optional() }) }, ({ work, p, body }) => {
  if (!db().prepare("UPDATE volumes SET title=coalesce(?,title), outline=coalesce(?,outline) WHERE id=? AND work_id=?").run(body.title ?? null, body.outline ?? null, p.id, work.id).changes) throw notFound();
});
route("DELETE", "/works/:work/volumes/:id", {}, ({ work, p }) => {
  if (!db().prepare("SELECT 1 FROM volumes WHERE id=? AND work_id=?").get(p.id, work.id)) throw notFound();
  if (db().prepare("SELECT 1 FROM episodes WHERE volume_id=?").get(p.id)) throw bad("회차가 있는 권은 지울 수 없습니다. 휴지통에 있는 회차도 포함합니다.");
  db().prepare("DELETE FROM volumes WHERE id=?").run(p.id);
});
route("PUT", "/works/:work/structure", { body: z.object({ volumes: z.array(z.object({ id: z.string(), episodes: z.array(z.string()) })) }) }, ({ work, body }) => {
  db().transaction(() => {
    const have = (sql: string) => (db().prepare(sql).pluck().all(work.id) as string[]).sort().join();
    const vols = body.volumes.map((v) => v.id), eps = body.volumes.flatMap((v) => v.episodes);
    if ([...vols].sort().join() !== have("SELECT id FROM volumes WHERE work_id=?") || [...eps].sort().join() !== have("SELECT id FROM episodes WHERE work_id=? AND deleted_at IS NULL"))
      throw new HttpError(409, "structure_changed", "그 사이 회차 목록이 바뀌었습니다. 다시 불러온 뒤 옮기세요.");
    // 휴지통 회차는 앞에 있던 회차 바로 뒤에 붙여 자리를 지킨다.
    const trash = [...order(work.id).values()]; const after = new Map<string | null, string[]>(); let prev: string | null = null;
    for (const t of trash) if (t.deleted) after.set(prev, [...(after.get(prev) ?? []), t.id]); else prev = t.id;
    const setV = db().prepare("UPDATE volumes SET position=? WHERE id=?"), setE = db().prepare("UPDATE episodes SET volume_id=?, position=? WHERE id=?");
    body.volumes.forEach((v, i) => {
      setV.run(i + 1, v.id); let n = 1;
      const put = (id: string) => setE.run(v.id, n++, id);
      if (i === 0) after.get(null)?.forEach(put);
      for (const e of v.episodes) { put(e); after.get(e)?.forEach(put); }
    });
    db().prepare("UPDATE works SET updated_at=? WHERE id=?").run(Date.now(), work.id);
  }).immediate();
});

// 회차
route("POST", "/works/:work/episodes", { body: z.object({ volumeId: z.string(), title }) }, ({ work, body }) => {
  if (!db().prepare("SELECT 1 FROM volumes WHERE id=? AND work_id=?").get(body.volumeId, work.id)) throw notFound();
  const pos = db().prepare("SELECT coalesce(max(position),0)+1 FROM episodes WHERE volume_id=?").pluck().get(body.volumeId) as number;
  return { id: insertEpisode(work.id, body.volumeId, pos, body.title, EMPTY) };
});
route("GET", "/works/:work/episodes/:id", {}, ({ work, p }) => ({ ...view(episode(work.id, p.id)), no: order(work.id).get(p.id)!.no }));
route("PUT", "/works/:work/episodes/:id", { body: z.object({ version: z.number().int(), doc: z.unknown() }) }, ({ work, p, body }) => save(work.id, p.id, body.version, parseDoc(body.doc)));
route("PATCH", "/works/:work/episodes/:id", { body: z.object({ title: title.optional(), status: z.enum(["idea", "drafting", "reviewing", "done"]).optional(), outline: z.array(long(4000)).max(100).optional(), summary: long(10000).optional() }) }, ({ work, p, body }) => {
  const e = episode(work.id, p.id);
  db().prepare("UPDATE episodes SET title=?, status=?, outline_json=?, summary=?, summary_version=?, updated_at=? WHERE id=?").run(body.title ?? e.title, body.status ?? e.status, body.outline ? JSON.stringify(body.outline) : e.outline_json,
    body.summary ?? e.summary, body.summary === undefined ? e.summary_version : body.summary ? e.version : null, Date.now(), e.id);
  return view(episode(work.id, p.id));
});
route("DELETE", "/works/:work/episodes/:id", {}, ({ work, p }) => { db().prepare("UPDATE episodes SET deleted_at=? WHERE id=?").run(Date.now(), episode(work.id, p.id).id); });
route("POST", "/works/:work/episodes/:id/restore", { body: z.object({}) }, ({ work, p }) => { db().prepare("UPDATE episodes SET deleted_at=NULL WHERE id=?").run(episode(work.id, p.id, true).id); });
route("DELETE", "/works/:work/episodes/:id/forever", {}, ({ work, p }) => {
  if (!episode(work.id, p.id, true).deleted_at) throw bad("먼저 휴지통으로 옮기세요.");
  purgeEpisode(work.id, p.id);
});

// 이력과 충돌
const revision = (workId: string, ep: string, id: string) => {
  const r = db().prepare("SELECT r.* FROM episode_revisions r JOIN episodes e ON e.id=r.episode_id WHERE r.id=? AND e.id=? AND e.work_id=? AND e.deleted_at IS NULL").get(id, ep, workId) as { id: string; reason: Reason; content_json: string; created_at: number } | undefined;
  if (!r) throw notFound(); return r;
};
route("GET", "/works/:work/episodes/:id/revisions", {}, ({ work, p }) => {
  episode(work.id, p.id);
  return (db().prepare("SELECT id,reason,created_at AS at,content_json FROM episode_revisions WHERE episode_id=? ORDER BY created_at DESC, id DESC LIMIT 500").all(p.id) as { id: string; reason: Reason; at: number; content_json: string }[])
    .map(({ content_json, ...r }) => ({ ...r, chars: count(docText(JSON.parse(content_json))).all }));
});
route("GET", "/works/:work/episodes/:id/revisions/:rev", {}, ({ work, p }) => { const r = revision(work.id, p.id, p.rev); return { id: r.id, reason: r.reason, at: r.created_at, doc: JSON.parse(r.content_json) }; });
route("POST", "/works/:work/episodes/:id/revisions", { body: z.object({}) }, ({ work, p }) => ({ id: addRevision(episode(work.id, p.id), "manual") }));
route("POST", "/works/:work/episodes/:id/revisions/:rev/restore", { body: z.object({ version: z.number().int() }) }, ({ work, p, body }) => {
  const doc = JSON.parse(revision(work.id, p.id, p.rev).content_json) as Doc;
  return { ...save(work.id, p.id, body.version, doc, { reason: "before_restore" }), doc };
});
route("POST", "/works/:work/episodes/:id/conflict", { body: z.object({ keep: z.enum(["mine", "theirs"]), version: z.number().int(), doc: z.unknown() }) }, ({ work, p, body }) => {
  const doc = parseDoc(body.doc);
  // 고르지 않은 쪽도 이력에 남긴다.
  if (body.keep === "mine") return { ...save(work.id, p.id, body.version, doc, { reason: "conflict" }), doc };
  const e = episode(work.id, p.id);
  addRevision({ id: e.id, version: e.version, content_json: JSON.stringify(doc) }, "conflict");
  return { version: e.version, status: e.status, updatedAt: e.updated_at, doc: JSON.parse(e.content_json) };
});

// 찾기·바꾸기
const find = z.string().min(1, "찾을 말을 입력하세요.").max(500).transform(nfc);
const places = (text: string, q: string) => { const out: number[] = []; for (let i = text.indexOf(q); i >= 0; i = text.indexOf(q, i + q.length)) out.push(i); return out; };
route("POST", "/works/:work/replace/preview", { body: z.object({ find, episodeId: z.string().optional() }) }, ({ work, body }) => {
  if (body.find.includes("\n")) throw bad("찾을 말에는 줄바꿈을 넣을 수 없습니다.");
  const ord = order(work.id);
  const eps = body.episodeId ? [episode(work.id, body.episodeId)] : (db().prepare("SELECT * FROM episodes WHERE work_id=? AND deleted_at IS NULL AND instr(content_text,?)>0").all(work.id, body.find) as Episode[]);
  return eps.sort((a, b) => ord.get(a.id)!.ord - ord.get(b.id)!.ord).map((e) => ({ id: e.id, no: ord.get(e.id)!.no, title: e.title, version: e.version,
    hits: places(e.content_text, body.find).map((at) => ({ at, before: e.content_text.slice(Math.max(0, at - 24), at).split("\n").at(-1), after: e.content_text.slice(at + body.find.length, at + body.find.length + 24).split("\n")[0] })) })).filter((e) => e.hits.length);
});
route("POST", "/works/:work/replace/apply", { body: z.object({ find, replace: z.string().max(500).transform(nfc), episodes: z.array(z.object({ id: z.string(), version: z.number().int(), at: z.array(z.number().int()).max(20000) })).min(1) }) }, ({ work, body }) => {
  if (/\n/.test(body.replace)) throw bad("바꿀 말에는 줄바꿈을 넣을 수 없습니다.");
  const batch = newId(); let n = 0;
  db().transaction(() => {
    for (const t of body.episodes) {
      const e = episode(work.id, t.id), ok = new Set(places(e.content_text, body.find)); let doc = JSON.parse(e.content_json) as Doc;
      if (e.version !== t.version || t.at.some((a) => !ok.has(a))) throw new HttpError(409, "changed", `‘${e.title}’이 미리보기 뒤에 바뀌었습니다. 다시 찾아보세요. 아무것도 바꾸지 않았습니다.`);
      for (const a of [...new Set(t.at)].sort((x, y) => y - x)) { doc = replaceRange(doc, a, a + body.find.length, body.replace); n++; }
      save(work.id, e.id, e.version, parseDoc(doc), { reason: "before_replace", batch });
    }
  }).immediate();
  return { batch, count: n };
});
route("POST", "/works/:work/replace/undo", { body: z.object({ batch: z.string(), force: z.boolean().default(false) }) }, ({ work, body }) =>
  db().transaction(() => {
    const revs = db().prepare("SELECT r.episode_id AS id, r.episode_version AS v, r.content_json AS json, e.version, e.title FROM episode_revisions r JOIN episodes e ON e.id=r.episode_id WHERE r.batch_id=? AND e.work_id=? AND e.deleted_at IS NULL").all(body.batch, work.id) as { id: string; v: number; json: string; version: number; title: string }[];
    if (!revs.length) throw notFound();
    const edited = revs.filter((r) => r.version !== r.v + 1);
    if (edited.length && !body.force) throw new HttpError(409, "edited_after", `바꾼 뒤에 더 고친 회차가 있습니다: ${edited.map((e) => e.title).join(", ")}. 그래도 되돌리면 지금 원고는 이력에 남습니다.`);
    for (const r of revs) save(work.id, r.id, r.version, JSON.parse(r.json), { reason: "before_restore" });
    return { count: revs.length };
  }).immediate());
