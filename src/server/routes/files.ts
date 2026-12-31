import { z } from "zod";
import { db, newId } from "../db.ts";
import { bad, nfc, notFound, readBody, route } from "../http.ts";
import { collect, toDocx, toEpub, toTxt } from "../export.ts";
import { readManuscript, split } from "../import.ts";
import { createWork, insertEpisode } from "./works.ts";
import { fromText } from "../../shared/doc.ts";

export function download(name: string, mime: string, data: Buffer | string) {
  const safe = name.replace(/[\\/:*?"<>|\r\n\u0000-\u001f]/g, " ").trim().slice(0, 120) || "원고";
  return new Response(data as BodyInit, { headers: { "content-type": mime, "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(safe)}`, "cache-control": "no-store" } });
}
route("GET", "/works/:work/export", {}, async ({ work, q, user }) => {
  const scope = q.get("scope") ?? "work", { name, chapters } = collect(work, scope, q.get("id") ?? undefined);
  switch (q.get("format")) {
    case "txt": return download(`${name}.txt`, "text/plain; charset=utf-8", toTxt(chapters));
    case "docx": return download(`${name}.docx`, "application/vnd.openxmlformats-officedocument.wordprocessingml.document", await toDocx(name, chapters));
    case "epub": return download(`${name}.epub`, "application/epub+zip", await toEpub(work, chapters, user.name));
    default: throw bad("형식을 고르세요.");
  }
});

const MAX = 20 * 1048576;
route("POST", "/import/preview", { raw: MAX }, async ({ req }) => {
  const c = split(await readManuscript(await readBody(req, MAX)));
  if (!c.length) throw bad("파일에 글이 없습니다.");
  return { chapters: c };
});
const text = (n: number) => z.string().max(n).transform(nfc);
route("POST", "/import", { body: z.object({ title: text(200).optional(), workId: z.string().optional(), chapters: z.array(z.object({ title: text(200), text: text(2_000_000) })).min(1).max(2000) }) }, ({ user, body }) =>
  db().transaction(() => {
    let work = body.workId, volume: string, pos = 0;
    if (work) {
      if (!db().prepare("SELECT 1 FROM works WHERE id=? AND owner_id=? AND deleted_at IS NULL").get(work, user.id)) throw notFound();
      volume = newId();
      db().prepare("INSERT INTO volumes(id,work_id,position,title) SELECT ?,?,coalesce(max(position),0)+1,'가져온 원고' FROM volumes WHERE work_id=?").run(volume, work, work);
    } else {
      if (!body.title?.trim()) throw bad("작품 제목을 입력하세요.");
      const c = createWork(user.id, body.title.trim()); work = c.id; volume = c.volumeId;
      db().prepare("DELETE FROM episodes WHERE id=?").run(c.episodeId);
    }
    for (const c of body.chapters) insertEpisode(work, volume, ++pos, c.title.trim() || `${pos}화`, fromText(c.text));
    return { id: work, count: pos };
  }).immediate());
