import { db } from "./db.ts";
import { nfc } from "./http.ts";
import { order } from "./manuscript.ts";

export type Hit = { kind: "episode" | "bible" | "note"; id: string; title: string; no?: number; snippet: string };
/** 세 글자 이상은 trigram 색인, 그보다 짧으면 해당 작품만 LIKE로 찾는다. */
export function search(workId: string, raw: string, limit = 50): Hit[] {
  const q = nfc(raw).trim();
  if (!q) return [];
  type R = { kind: Hit["kind"]; id: string; title: string; body: string };
  let rows: R[];
  if ([...q].length >= 3) rows = db().prepare(`SELECT m.kind, m.ref_id AS id, s.title, s.body FROM search_index s JOIN search_map m ON m.id=s.rowid
      WHERE search_index MATCH ? AND s.work_id=? AND NOT EXISTS (SELECT 1 FROM episodes e WHERE m.kind='episode' AND e.id=m.ref_id AND e.deleted_at IS NOT NULL) ORDER BY rank LIMIT ?`).all(`"${q.replaceAll('"', '""')}"`, workId, limit) as R[];
  else {
    const like = `%${q.replace(/[\\%_]/g, "\\$&")}%`;
    rows = db().prepare(`SELECT 'episode' AS kind, id, title, content_text AS body FROM episodes WHERE work_id=:w AND deleted_at IS NULL AND (title LIKE :q ESCAPE '\\' OR content_text LIKE :q ESCAPE '\\')
      UNION ALL SELECT 'bible', id, name, description FROM bible_entries WHERE work_id=:w AND (name LIKE :q ESCAPE '\\' OR EXISTS(SELECT 1 FROM json_each(aliases_json) WHERE value LIKE :q ESCAPE '\\') OR description LIKE :q ESCAPE '\\')
      UNION ALL SELECT 'note', id, title, body FROM notes WHERE work_id=:w AND (title LIKE :q ESCAPE '\\' OR body LIKE :q ESCAPE '\\') LIMIT :n`).all({ w: workId, q: like, n: limit }) as R[];
  }
  const ord = order(workId);
  for (const r of rows) if (r.kind === "bible") r.body = r.body.replace(/^\[(.*?)\] /, (_, a: string) => a.replace(/["]/g, "").replaceAll(",", ", ") + " ").trim();
  return rows.map((r) => {
    const i = r.body.toLowerCase().indexOf(q.toLowerCase()), from = Math.max(0, i - 30);
    return { kind: r.kind, id: r.id, title: r.title, ...(r.kind === "episode" ? { no: ord.get(r.id)?.no } : {}), snippet: (i < 0 ? r.body.slice(0, 80) : r.body.slice(from, i + q.length + 50)).replace(/\s+/g, " ") };
  });
}
