import { db, newId } from "./db.ts";
import { bad, HttpError, notFound } from "./http.ts";
import { cleanDoc, count, docText, type Doc } from "../shared/doc.ts";

export type Episode = {
  id: string; work_id: string; volume_id: string; position: number; title: string; status: "idea" | "drafting" | "reviewing" | "done";
  outline_json: string; content_json: string; content_text: string; summary: string; summary_version: number | null; version: number;
  deleted_at: number | null; created_at: number; updated_at: number;
};
export type Reason = "interval" | "manual" | "before_ai" | "before_restore" | "before_replace" | "conflict";

export function episode(workId: string, id: string, trashed = false): Episode {
  const e = db().prepare("SELECT * FROM episodes WHERE id=? AND work_id=?").get(id, workId) as Episode | undefined;
  if (!e || (!trashed && e.deleted_at)) throw notFound();
  return e;
}
export type Place = { id: string; title: string; ord: number; no: number; deleted: boolean };
/** 작품 안의 회차 순서. 앞뒤 비교는 ID나 제목이 아니라 이 순서로만 한다. */
export function order(workId: string): Map<string, Place> {
  const rows = db().prepare(`SELECT e.id, e.title, e.deleted_at FROM episodes e JOIN volumes v ON v.id=e.volume_id
    WHERE e.work_id=? ORDER BY v.position, v.id, e.position, e.id`).all(workId) as { id: string; title: string; deleted_at: number | null }[];
  let no = 0;
  return new Map(rows.map((r, ord) => [r.id, { id: r.id, title: r.title, ord, no: r.deleted_at ? 0 : ++no, deleted: !!r.deleted_at }]));
}
export function addRevision(e: Pick<Episode, "id" | "version" | "content_json">, reason: Reason, batch?: string) {
  const id = newId();
  db().prepare("INSERT INTO episode_revisions(id,episode_id,episode_version,reason,content_json,batch_id,created_at) VALUES(?,?,?,?,?,?,?)").run(id, e.id, e.version, reason, e.content_json, batch ?? null, Date.now());
  return id;
}
export function parseDoc(raw: unknown): Doc { try { return cleanDoc(raw); } catch (e) { throw bad((e as Error).message, "bad_document"); } }

const EVERY = 10 * 60_000;
/** 원고를 바꾸는 유일한 함수. 버전이 다르면 아무것도 바꾸지 않고 충돌로 알린다. */
export function save(workId: string, id: string, version: number, doc: Doc, keep?: { reason: Reason; batch?: string }) {
  return db().transaction(() => {
    const e = episode(workId, id);
    if (e.version !== version) throw conflict(e);
    const json = JSON.stringify(doc), text = docText(doc);
    if (json === e.content_json) return { version: e.version, status: e.status, updatedAt: e.updated_at, revision: undefined };
    let revision: string | undefined;
    if (keep) revision = addRevision(e, keep.reason, keep.batch);
    else if (e.content_text) {
      const last = db().prepare("SELECT max(created_at) FROM episode_revisions WHERE episode_id=?").pluck().get(id) as number | null;
      if (Date.now() - (last ?? 0) >= EVERY) addRevision(e, "interval");
    }
    // 완료한 회차를 고치면 다시 집필 중이 된다. 정리 결과는 버전 차이로 낡았음을 안다.
    const status = text !== e.content_text && (e.status === "idea" || e.status === "done") ? "drafting" : e.status, now = Date.now();
    const n = db().prepare("UPDATE episodes SET content_json=?, content_text=?, status=?, version=version+1, updated_at=? WHERE id=? AND version=?").run(json, text, status, now, id, version);
    if (!n.changes) throw conflict(episode(workId, id));
    db().prepare("UPDATE works SET updated_at=? WHERE id=?").run(now, workId);
    return { version: version + 1, status, updatedAt: now, revision };
  }).immediate();
}
const conflict = (e: Episode) => new HttpError(409, "conflict", "다른 곳에서 먼저 고친 원고가 있습니다.", { version: e.version, doc: JSON.parse(e.content_json), updatedAt: e.updated_at });

export function view(e: Episode) {
  return { id: e.id, volumeId: e.volume_id, title: e.title, status: e.status, version: e.version, doc: JSON.parse(e.content_json) as Doc, outline: JSON.parse(e.outline_json) as string[],
    summary: e.summary, summaryVersion: e.summary_version, stale: e.summary_version !== null && e.summary_version < e.version, updatedAt: e.updated_at, count: count(e.content_text) };
}

/** 회차를 영구 삭제하기 전에 그 회차를 가리키던 범위를 이웃 회차로 옮긴다. 비워 두면 "처음부터 유효"가 되어 미래 설정이 앞 회차로 샌다. */
export function purgeEpisode(workId: string, id: string) {
  db().transaction(() => {
    const all = [...order(workId).values()], i = all.findIndex((x) => x.id === id);
    if (i < 0) throw notFound();
    const next = all[i + 1]?.id ?? null, prev = all[i - 1]?.id ?? null, move = (t: string, c: string, to: string | null) => db().prepare(`UPDATE ${t} SET ${c}=? WHERE work_id=? AND ${c}=?`).run(to, workId, id);
    for (const t of ["bible_facts", "entry_looks"]) { move(t, "from_episode_id", next ?? prev); move(t, "until_episode_id", prev ?? next); }
    move("bible_entries", "reveal_episode_id", next ?? prev);
    move("foreshadows", "planted_episode_id", next ?? prev); move("foreshadows", "due_episode_id", next ?? prev); move("foreshadows", "resolved_episode_id", next ?? prev);
    db().prepare("DELETE FROM asset_links WHERE work_id=? AND target_kind='episode' AND target_id=?").run(workId, id);
    db().prepare("DELETE FROM proposals WHERE work_id=? AND target_kind IN ('episode','summary') AND target_id=? AND status='pending'").run(workId, id);
    db().prepare("DELETE FROM episodes WHERE id=? AND work_id=?").run(id, workId);
  }).immediate();
}
