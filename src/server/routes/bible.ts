import { z } from "zod";
import { db } from "../db.ts";
import { notFound, route } from "../http.ts";
import { appearances, at, createEntry, entries, entry, entrySchema, foreshadows, foreshadowSchema, mentioned, updateEntry, writeForeshadow, type Entry } from "../bible.ts";
import { episode, order } from "../manuscript.ts";
import { search } from "../search.ts";

const pics = (workId: string) => Map.groupBy(db().prepare("SELECT asset_id AS id, target_id AS target, role FROM asset_links WHERE work_id=? AND target_kind IN ('look','bible') ORDER BY asset_id").all(workId) as { id: string; target: string; role: string }[], (x) => x.target);
route("GET", "/works/:work/bible", {}, ({ work }) => {
  const p = pics(work.id);
  return { entries: entries(work.id).map((e) => ({ ...e, thumb: [...e.looks.flatMap((l) => p.get(l.id) ?? []), ...(p.get(e.id) ?? [])][0]?.id ?? null })),
    exclusions: db().prepare("SELECT episode_id AS episode, entry_id AS entry FROM mention_exclusions WHERE work_id=?").all(work.id) };
});
route("POST", "/works/:work/bible", { body: entrySchema }, ({ work, body }) => ({ id: createEntry(work.id, body) }));
route("GET", "/works/:work/bible/:id", {}, ({ work, p }) => {
  const e = entry(work.id, p.id), pic = pics(work.id);
  return { ...e, images: pic.get(e.id) ?? [], looks: e.looks.map((l) => ({ ...l, images: pic.get(l.id) ?? [] })), appearances: appearances(work.id, [e]).get(e.id) ?? [],
    inbound: db().prepare("SELECT r.from_entry_id AS \"from\", b.name, r.label FROM bible_relations r JOIN bible_entries b ON b.id=r.from_entry_id WHERE r.work_id=? AND r.to_entry_id=?").all(work.id, e.id),
    history: (db().prepare("SELECT id, entry_version AS version, note, created_at AS at, snapshot_json AS s FROM bible_revisions WHERE entry_id=? AND work_id=? ORDER BY entry_version DESC").all(e.id, work.id) as { s: string }[]).map(({ s, ...r }) => ({ ...r, snapshot: JSON.parse(s) as Entry })) };
});
route("PUT", "/works/:work/bible/:id", { body: entrySchema.extend({ version: z.number().int(), note: z.string().max(500).default("") }) }, ({ work, p, body }) => updateEntry(work.id, p.id, body.version, body, body.note));
route("DELETE", "/works/:work/bible/:id", {}, ({ work, p }) => {
  const e = entry(work.id, p.id);
  db().transaction(() => {
    for (const t of [e.id, ...e.looks.map((l) => l.id)]) db().prepare("DELETE FROM asset_links WHERE work_id=? AND target_kind IN ('bible','look') AND target_id=?").run(work.id, t);
    db().prepare("DELETE FROM bible_entries WHERE id=?").run(e.id);
  }).immediate();
});
route("GET", "/works/:work/episodes/:id/reference", {}, ({ work, p }) => {
  const { found, all } = mentioned(work.id, p.id), ord = order(work.id);
  return { episode: ord.get(p.id), entries: all.filter((e) => found.has(e.id) || e.pinned).map((e) => ({ ...at(ord, p.id, e), mentioned: found.has(e.id) })) };
});
route("POST", "/works/:work/episodes/:id/exclusions", { body: z.object({ entryId: z.string(), excluded: z.boolean() }) }, ({ work, p, body }) => {
  episode(work.id, p.id); entry(work.id, body.entryId);
  if (body.excluded) db().prepare("INSERT OR IGNORE INTO mention_exclusions(work_id,episode_id,entry_id) VALUES(?,?,?)").run(work.id, p.id, body.entryId);
  else db().prepare("DELETE FROM mention_exclusions WHERE episode_id=? AND entry_id=?").run(p.id, body.entryId);
});
route("GET", "/works/:work/foreshadows", {}, ({ work }) => foreshadows(work.id));
route("POST", "/works/:work/foreshadows", { body: foreshadowSchema }, ({ work, body }) => ({ id: writeForeshadow(work.id, body) }));
route("PUT", "/works/:work/foreshadows/:id", { body: foreshadowSchema }, ({ work, p, body }) => { writeForeshadow(work.id, body, p.id); });
route("DELETE", "/works/:work/foreshadows/:id", {}, ({ work, p }) => { if (!db().prepare("DELETE FROM foreshadows WHERE id=? AND work_id=?").run(p.id, work.id).changes) throw notFound(); });
route("GET", "/works/:work/search", {}, ({ work, q }) => search(work.id, (q.get("q") ?? "").slice(0, 200)));
