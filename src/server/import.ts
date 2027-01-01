import JSZip from "jszip";
import mammoth from "mammoth";
import { bad, nfc } from "./http.ts";
import { SCENE } from "../shared/doc.ts";

export async function readManuscript(buf: Buffer): Promise<string> {
  if (buf.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 3, 4]))) {
    try {
      const z = await JSZip.loadAsync(buf);
      // 작게 압축해 크게 풀리는 파일을 막는다.
      const size = Object.values(z.files).reduce((n, f) => n + ((f as unknown as { _data?: { uncompressedSize?: number } })._data?.uncompressedSize ?? 0), 0);
      if (size > 200 * 1048576 || !z.file("word/document.xml")) throw 0;
      // 원문 추출은 문단마다 빈 줄 하나를 덧붙인다.
      return nfc((await mammoth.extractRawText({ buffer: buf })).value.replace(/\n\n/g, "\n").trimEnd());
    } catch { throw bad("DOCX 파일을 읽을 수 없습니다."); }
  }
  let t: string;
  if (buf[0] === 0xff && buf[1] === 0xfe) t = new TextDecoder("utf-16le").decode(buf);
  else if (buf[0] === 0xfe && buf[1] === 0xff) t = new TextDecoder("utf-16be").decode(buf);
  else try { t = new TextDecoder("utf-8", { fatal: true }).decode(buf); } catch { try { t = new TextDecoder("euc-kr", { fatal: true }).decode(buf); } catch { throw bad("글자를 읽을 수 없습니다. UTF-8 TXT나 DOCX로 저장해 다시 올리세요."); } }
  if (t.includes("\0")) throw bad("TXT나 DOCX 파일만 가져올 수 있습니다.");
  return nfc(t.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n"));
}

const HEAD = /^\s*(?:[<\[【#*=-]+\s*)?(?:제?\s*\d{1,4}\s*(?:화|장|회|편)(?=$|[\s.:,\-–—)\]】>])|(?:프롤로그|에필로그|외전|후기)(?=$|[\s\d.:\-–—\]】>])|(?:chapter|ep\.?|episode)\s*\d+|\d{1,4}\s*[.)]\s*\S.{0,40}$|\d{1,4}\s*$)/i;
/** 제목처럼 보이는 줄에서 나눈다. 결과는 작가가 미리보기에서 고친다. */
export function split(text: string): { title: string; text: string }[] {
  const out: { title: string; lines: string[] }[] = []; let cur: { title: string; lines: string[] } | undefined;
  for (const line of text.split("\n")) {
    if (line.trim().length <= 60 && HEAD.test(line)) out.push((cur = { title: line.replace(/^[\s<\[【#*=-]+|[\s>\]】#*=-]+$/g, "") || line.trim(), lines: [] }));
    else { if (!cur) { if (!line.trim()) continue; out.push((cur = { title: "앞부분", lines: [] })); } cur.lines.push(/^\s*(\*\s*){3,}$/.test(line) ? SCENE : line.trimEnd()); }
  }
  if (out.length === 1 && out[0].title === "앞부분") out[0].title = "1화";
  return out.map((c) => ({ title: c.title.slice(0, 200), text: c.lines.join("\n").replace(/^\n+|\n+$/g, "") }));
}
