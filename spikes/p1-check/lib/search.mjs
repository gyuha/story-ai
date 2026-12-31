// 세 글자 이상은 trigram 색인, 그보다 짧으면 해당 작품만 LIKE로 찾는다.
export function search(db, workId, raw) {
  const q = raw.normalize("NFC").trim();
  if (!q) return [];
  if ([...q].length >= 3)
    return db.prepare(`SELECT m.kind, m.ref_id AS id, s.title FROM search_index s JOIN search_map m ON m.id=s.rowid
      WHERE search_index MATCH ? AND s.work_id=?
      AND NOT EXISTS (SELECT 1 FROM episodes e WHERE m.kind='episode' AND e.id=m.ref_id AND e.deleted_at IS NOT NULL) LIMIT 50`)
      .all(`"${q.replaceAll('"', '""')}"`, workId);
  const like = `%${q.replace(/[\\%_]/g, "\\$&")}%`;
  return db.prepare(`SELECT 'episode' AS kind, id, title FROM episodes WHERE work_id=:w AND deleted_at IS NULL AND (title LIKE :q ESCAPE '\\' OR content_text LIKE :q ESCAPE '\\')
    UNION ALL SELECT 'bible', id, name FROM bible_entries WHERE work_id=:w AND (name LIKE :q ESCAPE '\\' OR aliases_json LIKE :q ESCAPE '\\' OR description LIKE :q ESCAPE '\\')
    UNION ALL SELECT 'note', id, title FROM notes WHERE work_id=:w AND (title LIKE :q ESCAPE '\\' OR body LIKE :q ESCAPE '\\') LIMIT 50`).all({ w: workId, q: like });
}
