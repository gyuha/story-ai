import fs from "node:fs";
import { z } from "zod";
import { fileTypeFromBuffer } from "file-type";
import { extractText } from "unpdf";
import { db, FILES_DIR, getSetting, newId } from "../db.ts";
import { bad, nfc, notFound, readBody, route } from "../http.ts";
import { cleanImage, fileOf, storeFile, type Asset } from "../ai/images.ts";
import { entry } from "../bible.ts";
import { episode } from "../manuscript.ts";
import { ready, FAKE } from "../ai/catalog.ts";
import { backupStatus } from "../backup.ts";
import type { Run } from "../ai/tasks.ts";
import type { Segment } from "../ai/types.ts";
import { taskName, why } from "./ai.ts";

const txt = (n: number) => z.string().max(n).transform(nfc), url = z.url({ protocol: /^https?$/ }).max(4000);
const noteSchema = z.object({ kind: z.enum(["memo", "research", "link"]).default("memo"), title: txt(300).pipe(z.string().trim().min(1, "제목을 입력하세요.")), body: txt(200_000).default(""), tags: z.array(txt(50).pipe(z.string().trim().min(1))).max(30).default([]), sources: z.array(z.object({ url, title: txt(500), cited: txt(4000).default("") })).max(100).default([]) });
type Note = { id: string; kind: string; title: string; body: string; tags_json: string; created_at: number; updated_at: number };
const note = (work: string, id: string) => { const n = db().prepare("SELECT * FROM notes WHERE id=? AND work_id=?").get(id, work) as Note | undefined; if (!n) throw notFound(); return n; };
const view = (work: string, n: Note) => ({ id: n.id, kind: n.kind, title: n.title, body: n.body, tags: JSON.parse(n.tags_json) as string[], updatedAt: n.updated_at, links: db().prepare("SELECT episode_id AS episodeId, entry_id AS entryId FROM note_links WHERE note_id=? ORDER BY id").all(n.id), sources: db().prepare("SELECT url,title,cited_text AS cited,retrieved_at AS at FROM note_sources WHERE note_id=? ORDER BY id").all(n.id),
  files: db().prepare("SELECT a.id, a.mime_type AS mime, a.byte_size AS size, l.role FROM asset_links l JOIN assets a ON a.id=l.asset_id WHERE l.work_id=? AND l.target_kind='note' AND l.target_id=? ORDER BY a.id").all(work, n.id) });
function sources(id: string, list: { url: string; title: string; cited: string }[], at = Date.now()) { const s = db().prepare("INSERT INTO note_sources(id,note_id,url,title,cited_text,retrieved_at) VALUES(?,?,?,?,?,?)"); for (const x of list) s.run(newId(), id, x.url, x.title, x.cited, at); }
export function insertNote(work: string, b: Omit<z.output<typeof noteSchema>, "kind"> & { kind: string }, at?: number) { const id = newId(), now = Date.now(); db().prepare("INSERT INTO notes(id,work_id,kind,title,body,tags_json,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)").run(id, work, b.kind, b.title, b.body, JSON.stringify([...new Set(b.tags)]), now, now); sources(id, b.sources, at); return id; }

route("GET", "/works/:work/notes", {}, ({ work, q }) => { const tag = q.get("tag"); return (db().prepare("SELECT * FROM notes WHERE work_id=? AND (? IS NULL OR EXISTS(SELECT 1 FROM json_each(tags_json) WHERE value=?)) ORDER BY updated_at DESC, id DESC").all(work.id, tag, tag) as Note[]).map((n) => ({ ...view(work.id, n), body: n.body.slice(0, 300) })); });
route("GET", "/works/:work/notes/:id", {}, ({ work, p }) => view(work.id, note(work.id, p.id)));
route("POST", "/works/:work/notes", { body: noteSchema }, ({ work, body }) => ({ id: db().transaction(() => insertNote(work.id, body)).immediate() }));
route("PUT", "/works/:work/notes/:id", { body: noteSchema.omit({ kind: true, sources: true }).extend({ links: z.array(z.object({ episodeId: z.string().nullable().default(null), entryId: z.string().nullable().default(null) }).refine((l) => !l.episodeId !== !l.entryId, "연결할 회차나 설정을 하나 고르세요.")).max(50).optional() }) }, ({ work, p, body }) => { note(work.id, p.id); db().transaction(() => {
  if (body.links) { db().prepare("DELETE FROM note_links WHERE note_id=?").run(p.id); for (const l of body.links) { if (l.episodeId) episode(work.id, l.episodeId); else entry(work.id, l.entryId!); db().prepare("INSERT OR IGNORE INTO note_links(id,work_id,note_id,episode_id,entry_id) VALUES(?,?,?,?,?)").run(newId(), work.id, p.id, l.episodeId, l.entryId); } }
  db().prepare("UPDATE notes SET title=?,body=?,tags_json=?,updated_at=? WHERE id=?").run(body.title, body.body, JSON.stringify([...new Set(body.tags)]), Date.now(), p.id);
}).immediate(); });
route("DELETE", "/works/:work/notes/:id", {}, ({ work, p }) => {
  note(work.id, p.id); const gone: string[] = [];
  db().transaction(() => {
    for (const a of db().prepare("SELECT a.* FROM asset_links l JOIN assets a ON a.id=l.asset_id WHERE l.work_id=? AND l.target_kind='note' AND l.target_id=? AND l.role='attachment'").all(work.id, p.id) as Asset[]) { gone.push(fileOf(a)); db().prepare("DELETE FROM assets WHERE id=?").run(a.id); }
    db().prepare("DELETE FROM asset_links WHERE work_id=? AND target_kind='note' AND target_id=?").run(work.id, p.id); db().prepare("DELETE FROM notes WHERE id=?").run(p.id);
  }).immediate(); for (const f of gone) fs.rmSync(f, { force: true });
});
/** 조사 결과를 자료함에 저장한다. 본문은 서버에 남은 결과에서 만들어 출처가 바뀌지 않게 한다. */
route("POST", "/works/:work/notes/from-run", { body: z.object({ runId: z.string(), title: txt(300).optional(), tags: z.array(txt(50)).max(30).default([]) }) }, ({ work, body }) => {
  const r = db().prepare("SELECT * FROM ai_runs WHERE id=? AND work_id=? AND task='research' AND status='succeeded'").get(body.runId, work.id) as Run | undefined; if (!r) throw notFound();
  const res = JSON.parse(r.result_json!) as { segments: Segment[]; question: string }, list = [...new Map(res.segments.flatMap((s) => s.sources).filter((s) => url.safeParse(s.url).success).map((s) => [s.url, s])).values()];
  const text = res.segments.map((s) => s.text + s.sources.map((x) => list.findIndex((l) => l.url === x.url) + 1).filter(Boolean).filter((n, i, a) => a.indexOf(n) === i).map((n) => `[${n}]`).join("")).join("");
  return { id: db().transaction(() => insertNote(work.id, { kind: "research", title: body.title?.trim() || res.question.slice(0, 200), body: text, tags: body.tags, sources: list }, r.finished_at!)).immediate() };
});
const MAX = 50 * 1048576;
route("POST", "/works/:work/notes/file", { raw: MAX }, async ({ req, work, q }) => {
  const buf = await readBody(req, MAX), t = await fileTypeFromBuffer(buf), title = nfc(q.get("name") ?? "").replace(/\.[^.]+$/, "").trim().slice(0, 300) || "파일"; let body = "", f: Parameters<typeof storeFile>[1];
  if (t?.mime === "application/pdf") {
    // 검색과 질의에 쓰도록 PDF의 글을 뽑아 둔다. 스캔한 그림뿐이면 비어 있다.
    try { body = nfc((await extractText(new Uint8Array(buf), { mergePages: true })).text).slice(0, 200_000).trim(); } catch { throw bad("PDF 파일을 읽을 수 없습니다. 암호가 걸려 있는지 확인하세요."); }
    f = { data: buf, mime: "application/pdf", ext: "pdf" };
  } else if (t && ["image/png", "image/jpeg", "image/webp"].includes(t.mime)) f = await cleanImage(buf); else throw bad("PDF, PNG, JPG, WEBP 파일만 올릴 수 있습니다.", "bad_file");
  const save = storeFile(work.id, f);
  return db().transaction(() => { const id = insertNote(work.id, { kind: "file", title, body, tags: [], sources: [] }), a = save({ recipe: { upload: true } }); db().prepare("INSERT INTO asset_links(work_id,asset_id,target_kind,target_id,role) VALUES(?,?,'note',?,'attachment')").run(work.id, a, id); return { id, readable: !!body }; }).immediate();
});

// 상태 확인(소유자). 다른 사람의 작품 제목이나 원고는 싣지 않는다.
route("GET", "/admin/status", { access: "owner" }, () => {
  const d = fs.statfsSync(FILES_DIR.replace(/\/files$/, "")), now = Date.now(), beat = getSetting<number | null>("worker_heartbeat", null), b = backupStatus();
  const errors = db().prepare("SELECT provider, error_code AS code, count(*) AS n, max(finished_at) AS last FROM ai_runs WHERE status='failed' AND connection_id IS NULL AND finished_at>? GROUP BY provider, error_code ORDER BY last DESC").all(now - 7 * 864e5) as { provider: string; code: string; n: number; last: number }[];
  return { backup: { ...b, dbLate: !b.db?.ok || now - b.db.at > 26 * 3600_000, externalLate: !b.external?.ok || now - b.external.at > 3 * 3600_000 }, disk: { free: d.bavail * d.bsize, total: d.blocks * d.bsize, low: d.bavail * d.bsize < 5 * 1024 ** 3 || d.bavail / d.blocks < 0.1 },
    worker: { at: beat, ok: !!beat && now - beat < 60_000 }, providers: ready(), fake: FAKE, errors: errors.map((e) => ({ ...e, message: why(e.code) })), queued: db().prepare("SELECT count(*) FROM ai_runs WHERE status='queued'").pluck().get(),
    failed: (db().prepare("SELECT id, task, model, error_code AS code, finished_at AS at FROM ai_runs WHERE status='failed' ORDER BY finished_at DESC LIMIT 20").all() as { task: string; code: string }[]).map((r) => ({ ...r, name: taskName(r.task), message: why(r.code) })) };
});
/** 외부 감시용. 로그인 없이 살아 있는지만 답한다. */
route("GET", "/health", { access: "public" }, () => { db().prepare("SELECT 1").get(); const b = getSetting<number>("worker_heartbeat", 0); if (Date.now() - b > 120_000) return Response.json({ ok: false, worker: false }, { status: 503 }); return { ok: true }; });
