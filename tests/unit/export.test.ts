import test from "node:test";
import assert from "node:assert/strict";
import JSZip from "jszip";
import { person } from "../helpers.ts";
import { docText } from "../../src/shared/doc.ts";
import { split } from "../../src/server/import.ts";

const a = await person("w"), w = await a.post("/works", { title: "검은 용/필경사" }), W = `/works/${w.id}`;
const doc = { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "린", marks: [{ type: "memo", attrs: { id: "1", text: "비밀메모" } }] }, { type: "text", text: "이 <웃었다> & 끝", marks: [{ type: "bold" }] }] }, { type: "horizontalRule" }, { type: "paragraph" }, { type: "paragraph", content: [{ type: "text", text: "둘째 문단" }] }] };
await a.put(`${W}/episodes/${w.episodeId}`, { version: 1, doc });
const v2 = (await a.post(`${W}/volumes`, { title: "2권" })).id, e2 = (await a.post(`${W}/episodes`, { volumeId: v2, title: "2화" })).id;
await a.put(`${W}/episodes/${e2}`, { version: 1, doc: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "이권 본문" }] }] } });
const get = async (q: string) => { const r = await a.raw("GET", `${W}/export?${q}`); assert.equal(r.status, 200); return { buf: Buffer.from(await r.raw.arrayBuffer()), name: decodeURIComponent(r.headers.get("content-disposition")!) }; };

test("F-OUT-1 회차·권·작품을 TXT로 내보내고 메모는 빠진다", async () => {
  const all = await get("scope=work&format=txt"), t = all.buf.toString("utf8");
  assert.equal(t, "\uFEFF1화\r\n\r\n린이 <웃었다> & 끝\r\n***\r\n\r\n둘째 문단\r\n\r\n\r\n2화\r\n\r\n이권 본문"); assert.match(all.name, /검은 용 필경사\.txt/);
  assert.ok(!(await get(`scope=episode&id=${w.episodeId}&format=txt`)).buf.toString().includes("이권")); assert.ok(!(await get(`scope=volume&id=${v2}&format=txt`)).buf.toString().includes("웃었다"));
  await a.get(`${W}/export?scope=episode&id=없음&format=txt`, 404);
});
test("F-OUT-1 F-OUT-2 DOCX로 내보낸 원고를 다시 가져오면 같은 글이 된다", async () => {
  const { buf } = await get("scope=work&format=docx"), xml = await (await JSZip.loadAsync(buf)).file("word/document.xml")!.async("string");
  assert.ok(!xml.includes("비밀메모")); assert.ok(xml.includes("<w:b/>"));
  const { chapters } = await a.raw("POST", "/import/preview", new Uint8Array(buf)).then((r) => r.data); assert.deepEqual(chapters.map((c: any) => c.title), ["1화", "2화"]);
  assert.equal(chapters[0].text, "린이 <웃었다> & 끝\n***\n\n둘째 문단");
  const n = await a.post("/import", { title: "가져온 작품", chapters }), eps = (await a.get(`/works/${n.id}`)).volumes[0].episodes; assert.equal(eps.length, 2);
  assert.equal(docText((await a.get(`/works/${n.id}/episodes/${eps[0].id}`)).doc), "린이 <웃었다> & 끝\n***\n\n둘째 문단");
  await a.post("/import", { workId: w.id, chapters }); assert.equal((await a.get(W)).volumes.at(-1).title, "가져온 원고");
});
test("F-OUT-2 TXT의 인코딩과 여러 제목 모양을 알아본다", async () => {
  const cp949 = new Uint8Array([0xc1, 0xa6, 0x31, 0xc8, 0xad, 0x0a, 0xb0, 0xa1]); // 제1화\n가
  assert.deepEqual((await a.raw("POST", "/import/preview", cp949)).data.chapters, [{ title: "제1화", text: "가" }]);
  assert.deepEqual((await a.raw("POST", "/import/preview", new Uint8Array(Buffer.from("\uFEFF프롤로그\n글", "utf16le")))).data.chapters, [{ title: "프롤로그", text: "글" }]);
  assert.deepEqual(split("머리말\n\n1화. 시작\n10장의 편지를 받았다.\n[2화]\n나\n003\n다\n외전 1\n라").map((c) => c.title), ["앞부분", "1화. 시작", "2화", "003", "외전 1"]);
  assert.deepEqual(split("제목 없는 글\n둘째 줄"), [{ title: "1화", text: "제목 없는 글\n둘째 줄" }]);
  for (const b of [[0x50, 0x4b, 3, 4, 9, 9], [0, 1, 2, 3], []]) assert.equal((await a.raw("POST", "/import/preview", new Uint8Array(b))).status, 400);
  assert.equal((await a.raw("POST", "/import/preview", new Uint8Array(21 * 1048576))).status, 413);
});
