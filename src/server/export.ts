import fs from "node:fs";
import path from "node:path";
import { AlignmentType, Document, HeadingLevel, Packer, PageBreak, Paragraph, TextRun } from "docx";
import JSZip from "jszip";
import sharp from "sharp";
import { db, FILES_DIR } from "./db.ts";
import { bad, notFound, type Work } from "./http.ts";
import { blockText, SCENE, type Block, type Doc } from "../shared/doc.ts";

export type Chapter = { volume: string; title: string; doc: Doc };
export function collect(work: Work, scope: string, id?: string): { name: string; chapters: Chapter[] } {
  const rows = (where: string, ...a: string[]) => (db().prepare(`SELECT v.title AS volume, e.title, e.content_json AS json FROM episodes e JOIN volumes v ON v.id=e.volume_id WHERE e.work_id=? AND e.deleted_at IS NULL ${where} ORDER BY v.position, v.id, e.position, e.id`)
    .all(work.id, ...a) as { volume: string; title: string; json: string }[]).map((r) => ({ volume: r.volume, title: r.title, doc: JSON.parse(r.json) as Doc }));
  const chapters = scope === "episode" ? rows("AND e.id=?", id ?? "") : scope === "volume" ? rows("AND v.id=?", id ?? "") : rows("");
  if (!chapters.length) throw scope === "work" ? bad("내보낼 회차가 없습니다.") : notFound();
  return { name: scope === "episode" ? `${work.title} ${chapters[0].title}` : scope === "volume" ? `${work.title} ${chapters[0].volume}` : work.title, chapters };
}

export function toTxt(ch: Chapter[]) {
  return Buffer.from("\uFEFF" + ch.map((c) => `${c.title}\n\n${c.doc.content.map(blockText).join("\n")}`).join("\n\n\n").replace(/\n/g, "\r\n"), "utf8");
}

const FONT = { ascii: "Batang", hAnsi: "Batang", eastAsia: "바탕" };
export function toDocx(title: string, ch: Chapter[]): Promise<Buffer> {
  const para = (b: Block) => b.type === "horizontalRule" ? new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 240, after: 240 }, children: [new TextRun(SCENE)] })
    : new Paragraph({ spacing: { line: 400 }, children: (b.content ?? []).map((i) => i.type === "hardBreak" ? new TextRun({ break: 1 })
      : new TextRun({ text: i.text, bold: i.marks?.some((m) => m.type === "bold"), italics: i.marks?.some((m) => m.type === "italic") })) });
  return Packer.toBuffer(new Document({
    title, creator: "", description: "", styles: { default: { document: { run: { font: FONT, size: 22 } } } },
    sections: [{ children: ch.flatMap((c, i) => [
      ...(i ? [new Paragraph({ children: [new PageBreak()] })] : []),
      new Paragraph({ heading: HeadingLevel.HEADING_1, spacing: { after: 360 }, children: [new TextRun({ text: c.title, font: FONT })] }),
      ...c.doc.content.map(para)]) }],
  }));
}

// XML에 쓸 수 없는 제어 문자는 뺀다.
const x = (s: string) => s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const page = (title: string, body: string, head = "") => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="ko" lang="ko"><head><title>${x(title)}</title><link rel="stylesheet" type="text/css" href="style.css"/>${head}</head><body>${body}</body></html>`;
export async function toEpub(work: Work, ch: Chapter[], author: string): Promise<Buffer> {
  const z = new JSZip(); z.file("mimetype", "application/epub+zip", { compression: "STORE" });
  z.file("META-INF/container.xml", `<?xml version="1.0" encoding="UTF-8"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`);
  const put = (n: string, c: string | Buffer) => z.file(`OEBPS/${n}`, c);
  put("style.css", "body{line-height:1.9;margin:5%}h1{font-size:1.4em;margin:2em 0}p{margin:0;text-indent:1em;min-height:1.9em}.scene{text-align:center;text-indent:0;margin:1.5em 0}.cover{text-align:center;margin:0}.cover img{max-width:100%;max-height:100%}");
  const file = db().prepare("SELECT a.storage_path FROM asset_links l JOIN assets a ON a.id=l.asset_id WHERE l.work_id=? AND l.target_kind='work' AND l.role='cover'").pluck().get(work.id) as string | undefined;
  // 정해 둔 표지가 없으면 제목만 있는 표지를 만든다.
  const cover = file && fs.existsSync(path.join(FILES_DIR, file)) ? await sharp(path.join(FILES_DIR, file)).resize({ width: 1600, height: 2560, fit: "inside", withoutEnlargement: true }).jpeg({ quality: 88 }).toBuffer()
    : await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="1500"><rect width="1000" height="1500" fill="#1d2930"/>${[...work.title].reduce<string[]>((l, c) => { if (!l.length || [...l.at(-1)!].length >= 10) l.push(""); l[l.length - 1] += c; return l; }, []).slice(0, 6).map((l, i) => `<text x="80" y="${360 + i * 110}" font-size="84" font-family="serif" fill="#fbfcfd">${x(l.trim())}</text>`).join("")}</svg>`)).jpeg({ quality: 90 }).toBuffer();
  put("cover.jpg", cover); put("cover.xhtml", page(work.title, `<div class="cover"><img src="cover.jpg" alt="${x(work.title)} 표지"/></div>`));
  const inline = (b: Block) => b.type === "horizontalRule" ? "" : (b.content ?? []).map((i) => {
    if (i.type === "hardBreak") return "<br/>"; let t = x(i.text);
    if (i.marks?.some((m) => m.type === "italic")) t = `<em>${t}</em>`; if (i.marks?.some((m) => m.type === "bold")) t = `<strong>${t}</strong>`; return t;
  }).join("");
  ch.forEach((c, i) => put(`c${i + 1}.xhtml`, page(c.title, `<h1>${x(c.title)}</h1>${c.doc.content.map((b) => b.type === "horizontalRule" ? `<p class="scene">${SCENE}</p>` : `<p>${inline(b)}</p>`).join("\n")}`)));
  const vols: { title: string; items: number[] }[] = []; ch.forEach((c, i) => { if (vols.at(-1)?.title !== c.volume) vols.push({ title: c.volume, items: [] }); vols.at(-1)!.items.push(i); });
  const li = (i: number) => `<li><a href="c${i + 1}.xhtml">${x(ch[i].title)}</a></li>`;
  put("nav.xhtml", page("차례", `<nav epub:type="toc" id="toc"><h1>차례</h1><ol>${vols.length > 1 ? vols.map((v) => `<li><a href="c${v.items[0] + 1}.xhtml">${x(v.title)}</a><ol>${v.items.map(li).join("")}</ol></li>`).join("") : ch.map((_, i) => li(i)).join("")}</ol></nav>`));
  put("content.opf", `<?xml version="1.0" encoding="UTF-8"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id" xml:lang="ko"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">urn:uuid:${work.id}</dc:identifier><dc:title>${x(work.title)}</dc:title><dc:language>ko</dc:language><dc:creator>${x(author)}</dc:creator><meta property="dcterms:modified">${new Date().toISOString().slice(0, 19)}Z</meta><meta name="cover" content="cover-image"/></metadata>
<manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="css" href="style.css" media-type="text/css"/><item id="cover-image" href="cover.jpg" media-type="image/jpeg" properties="cover-image"/><item id="cover" href="cover.xhtml" media-type="application/xhtml+xml"/>${ch.map((_, i) => `<item id="c${i + 1}" href="c${i + 1}.xhtml" media-type="application/xhtml+xml"/>`).join("")}</manifest>
<spine><itemref idref="cover"/><itemref idref="nav"/>${ch.map((_, i) => `<itemref idref="c${i + 1}"/>`).join("")}</spine></package>`);
  return z.generateAsync({ type: "nodebuffer", compression: "DEFLATE", mimeType: "application/epub+zip" });
}
