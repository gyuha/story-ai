import fs from "node:fs";
import path from "node:path";
import { db, FILES_DIR } from "../server/db.ts";
import { purgeEpisode } from "../server/manuscript.ts";
import { purgeWork } from "../server/routes/works.ts";

const DAY = 864e5;
/** 하루 한 번 하는 정리. 휴지통 30일, 자동 이력 솎기, AI 입력 90일, 주인 없는 파일. */
export async function maintain(now = Date.now()) {
  for (const id of db().prepare("SELECT id FROM works WHERE deleted_at<?").pluck().all(now - 30 * DAY) as string[]) purgeWork(id);
  for (const e of db().prepare("SELECT id,work_id FROM episodes WHERE deleted_at<?").all(now - 30 * DAY) as { id: string; work_id: string }[]) purgeEpisode(e.work_id, e.id);
  // 7일까지 모두, 90일까지 하루(한국 시간) 마지막 하나. 직접 만든 이력과 AI·복원·바꾸기 직전 이력은 지우지 않는다.
  db().prepare(`DELETE FROM episode_revisions WHERE reason='interval' AND created_at<? AND (created_at<? OR id NOT IN (
    SELECT id FROM (SELECT id, row_number() OVER (PARTITION BY episode_id, (created_at+32400000)/86400000 ORDER BY created_at DESC, id DESC) AS n FROM episode_revisions WHERE reason='interval') WHERE n=1))`).run(now - 7 * DAY, now - 90 * DAY);
  db().prepare("UPDATE ai_runs SET input_json='{}', context_json=(SELECT json_group_array(json_remove(value,'$.text')) FROM json_each(context_json)) WHERE finished_at<? AND input_json<>'{}'").run(now - 90 * DAY);
  db().prepare("DELETE FROM login_attempts WHERE reset_at<?").run(now);
  db().prepare("DELETE FROM access_links WHERE expires_at<?").run(now - 30 * DAY);
  // 막 쓰는 중인 파일을 지우지 않도록 하루 지난 것만 본다.
  const known = new Set(db().prepare("SELECT storage_path FROM assets").pluck().all() as string[]);
  if (fs.existsSync(FILES_DIR)) for (const f of fs.readdirSync(FILES_DIR, { recursive: true, withFileTypes: true })) {
    const full = path.join(f.parentPath, f.name);
    if (f.isFile() && !known.has(path.relative(FILES_DIR, full)) && fs.statSync(full).mtimeMs < now - DAY) fs.rmSync(full);
  }
}
