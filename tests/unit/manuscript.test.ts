import test from "node:test";
import assert from "node:assert/strict";
import { db, para, person } from "../helpers.ts";
import { cleanDoc, count, docText, fromText, replaceRange, type Doc } from "../../src/shared/doc.ts";

const a = await person("writer"), w = await a.post("/works", { title: "검은 용의 필경사" }), W = `/works/${w.id}`;
const ep = async (title: string, ...lines: string[]) => {
  const v = (await a.get(W)).volumes[0].id, { id } = await a.post(`${W}/episodes`, { volumeId: v, title });
  if (lines.length) await a.put(`${W}/episodes/${id}`, { version: 1, doc: para(...lines) }); return id as string;
};
const text = (id: string) => db().prepare("SELECT content_text FROM episodes WHERE id=?").pluck().get(id);

test("글자 위치 계산: 범위를 바꿔도 밖의 꾸밈과 메모는 남는다", () => {
  const d: Doc = { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "가나" }, { type: "text", text: "다라", marks: [{ type: "bold" }, { type: "memo", attrs: { id: "m", text: "비밀 메모" } }] }] }, { type: "horizontalRule" }, { type: "paragraph", content: [{ type: "text", text: "마바사" }] }] };
  assert.equal(docText(d), "가나다라\n***\n마바사");
  assert.deepEqual(replaceRange(d, 1, 3, "XY").content[0], { type: "paragraph", content: [{ type: "text", text: "가" }, { type: "text", text: "XY" }, { type: "text", text: "라", marks: [{ type: "bold" }, { type: "memo", attrs: { id: "m", text: "비밀 메모" } }] }] });
  // 무작위 위치에서 문자열 치환과 결과가 같아야 한다.
  const base = fromText("첫 문단이다.\n\n둘째 “대사”\n셋째 문단\n끝"), t = docText(base);
  for (let i = 0; i < 400; i++) { const f = Math.floor(Math.random() * (t.length + 1)), to = f + Math.floor(Math.random() * (t.length - f + 1)), x = ["", "새 글", "두\n줄", "\n", "가\n\n나"][i % 5]; assert.equal(docText(replaceRange(base, f, to, x)), t.slice(0, f) + x + t.slice(to)); }
  assert.throws(() => cleanDoc({ type: "doc", content: [{ type: "image", attrs: { src: "x" } }] }));
  assert.equal(docText(cleanDoc(para("한글".normalize("NFD")))), "한글");
});
test("F-EDIT-3 공백 포함·제외 글자 수", () => {
  assert.deepEqual(count("가 나\n***\n다😀"), { all: 5, noSpace: 4 });
});
test("F-WORK-1 F-WORK-3 작품을 여러 개 만들고 설정을 따로 저장한다", async () => {
  const o = await a.post("/works", { title: "다른 작품" });
  await a.patch(W, { profile: { genre: "로맨스 판타지", pov: "3인칭 제한", style: "짧은 문장", banned: ["문득"], goal: 5500 } });
  assert.deepEqual((await a.get(W)).profile, { genre: "로맨스 판타지", pov: "3인칭 제한", style: "짧은 문장", banned: ["문득"], goal: 5500, models: {} });
  assert.equal((await a.get(`/works/${o.id}`)).profile.genre, "");
  await a.patch(`/works/${o.id}`, { archived: true, title: "바꾼 제목" });
  const l = await a.get("/works"); assert.equal(l.length, 2); assert.deepEqual(l.filter((x: any) => x.archived).map((x: any) => x.title), ["바꾼 제목"]);
  await a.post("/works", { title: "  " }, 400);
});
test("F-WORK-2 순서를 바꾸고 다른 권으로 옮겨도 본문이 유지된다", async () => {
  const x = await ep("둘", "둘째 본문"), y = await ep("셋", "셋째 본문"), v2 = (await a.post(`${W}/volumes`, { title: "2권" })).id, s = await a.get(W), first = s.volumes[0].episodes[0].id;
  await a.put(`${W}/structure`, { volumes: [{ id: s.volumes[0].id, episodes: [y, first] }, { id: v2, episodes: [x] }] });
  const n = await a.get(W); assert.deepEqual(n.volumes.map((v: any) => v.episodes.map((e: any) => [e.id, e.no])), [[[y, 1], [first, 2]], [[x, 3]]]);
  assert.equal(text(x), "둘째 본문"); assert.equal(text(y), "셋째 본문");
  await a.put(`${W}/structure`, { volumes: [{ id: s.volumes[0].id, episodes: [y] }, { id: v2, episodes: [x] }] }, 409);
  await a.del(`${W}/volumes/${v2}`, 400);
});
test("F-WORK-4 휴지통에서 되돌리고, 30일이 지나면 지운다", async () => {
  const x = await ep("지울 회차", "남아야 할 글"); await a.del(`${W}/episodes/${x}`); await a.get(`${W}/episodes/${x}`, 404); await a.put(`${W}/episodes/${x}`, { version: 2, doc: para("x") }, 404);
  assert.ok((await a.get("/trash")).episodes.some((e: any) => e.id === x)); await a.post(`${W}/episodes/${x}/restore`); assert.equal(docText((await a.get(`${W}/episodes/${x}`)).doc), "남아야 할 글");
  const o = await a.post("/works", { title: "지울 작품" }); await a.del(`/works/${o.id}/forever`, 400); await a.del(`/works/${o.id}`); await a.get(`/works/${o.id}`, 404); await a.post(`/works/${o.id}/restore`); await a.get(`/works/${o.id}`);
  await a.del(`/works/${o.id}`); await a.del(`${W}/episodes/${x}`);
  const { maintain } = await import("../../src/worker/maintain.ts"); await maintain(Date.now() + 29 * 864e5); assert.equal((await a.get("/trash")).works.length, 1);
  await maintain(Date.now() + 31 * 864e5); const t = await a.get("/trash"); assert.deepEqual([t.works.length, t.episodes.length], [0, 0]);
});
test("F-EDIT-1 F-EDIT-4 버전이 다르면 덮어쓰지 않고 양쪽을 남긴다", async () => {
  const x = await ep("충돌", "처음"), U = `${W}/episodes/${x}`;
  assert.equal((await a.put(U, { version: 2, doc: para("첫 탭") })).version, 3);
  const c = await a.raw("PUT", U, { version: 2, doc: para("둘째 탭") }); assert.equal(c.status, 409); assert.equal(docText(c.data.doc), "첫 탭"); assert.equal(text(x), "첫 탭");
  await a.post(`${U}/conflict`, { keep: "theirs", version: 3, doc: para("둘째 탭") }); assert.equal(text(x), "첫 탭");
  const r = await a.post(`${U}/conflict`, { keep: "mine", version: 3, doc: para("둘째 탭") }); assert.equal(r.version, 4); assert.equal(text(x), "둘째 탭");
  const revs = await a.get(`${U}/revisions`), docs = await Promise.all(revs.filter((v: any) => v.reason === "conflict").map((v: any) => a.get(`${U}/revisions/${v.id}`)));
  assert.deepEqual(docs.map((d) => docText(d.doc)).sort(), ["둘째 탭", "첫 탭"].sort());
  const many = await Promise.all(Array.from({ length: 8 }, (_, i) => a.raw("PUT", U, { version: 4, doc: para(`동시 ${i}`) }))); assert.equal(many.filter((m) => m.status === 200).length, 1);
  await a.put(U, { version: 5, doc: { type: "doc", content: [{ type: "image" }] } }, 400);
});
test("F-EDIT-2 이력을 비교·복원하고 복원 직전 상태도 남는다", async () => {
  const x = await ep("이력", "하나"), U = `${W}/episodes/${x}`; await a.post(`${U}/revisions`); await a.put(U, { version: 2, doc: para("둘") });
  const r0 = (await a.get(`${U}/revisions`))[0], r = await a.post(`${U}/revisions/${r0.id}/restore`, { version: 3 }); assert.equal(docText(r.doc), "하나"); assert.equal(text(x), "하나");
  const last = (await a.get(`${U}/revisions`))[0]; assert.equal(last.reason, "before_restore"); assert.equal(docText((await a.get(`${U}/revisions/${last.id}`)).doc), "둘");
  // 자동 이력은 10분마다 하나
  db().prepare("UPDATE episode_revisions SET created_at=created_at-700000 WHERE episode_id=?").run(x);
  await a.put(U, { version: 4, doc: para("셋") }); await a.put(U, { version: 5, doc: para("넷") });
  assert.equal((await a.get(`${U}/revisions`)).filter((v: any) => v.reason === "interval").length, 1);
});
test("자동 이력은 7일 뒤 하루 하나, 90일 뒤 정리하고 직접 만든 이력은 남긴다", async () => {
  const x = await ep("보관", "글"), day = 864e5, add = db().prepare("INSERT INTO episode_revisions(id,episode_id,episode_version,reason,content_json,created_at) VALUES(?,?,1,?,'{}',?)"), noon = Math.floor(Date.now() / day) * day;
  for (let i = 0; i < 3; i++) { add.run(`n${i}`, x, "interval", noon - 2 * day + i * 6e5); add.run(`m${i}`, x, "interval", noon - 20 * day + i * 6e5); add.run(`o${i}`, x, "interval", noon - 100 * day + i * 6e5); }
  add.run("keep", x, "manual", noon - 300 * day); const { maintain } = await import("../../src/worker/maintain.ts"); await maintain();
  assert.deepEqual(db().prepare("SELECT id FROM episode_revisions WHERE episode_id=? ORDER BY id").pluck().all(x), ["keep", "m2", "n0", "n1", "n2"]);
});
test("F-EDIT-5 미리 보고 고른 곳만 바꾸고 한 번에 되돌린다", async () => {
  const x = await ep("바꾸기1", "린은 린넨을 들었다.", "린이 웃었다."), y = await ep("바꾸기2", "린의 책");
  const pv = await a.post(`${W}/replace/preview`, { find: "린" }), px = pv.find((e: any) => e.id === x), py = pv.find((e: any) => e.id === y); assert.equal(px.hits.length, 3);
  const pick = { find: "린", replace: "린다", episodes: [{ id: x, version: px.version, at: [px.hits[0].at, px.hits[2].at] }, { id: y, version: py.version, at: [0] }] };
  const r = await a.post(`${W}/replace/apply`, pick); assert.equal(r.count, 3); assert.equal(text(x), "린다은 린넨을 들었다.\n린다이 웃었다."); assert.equal(text(y), "린다의 책");
  await a.post(`${W}/replace/apply`, pick, 409); await a.post(`${W}/replace/undo`, { batch: r.batch }); assert.equal(text(x), "린은 린넨을 들었다.\n린이 웃었다."); assert.equal(text(y), "린의 책");
  assert.equal((await a.post(`${W}/replace/preview`, { find: "린", episodeId: y })).length, 1);
});
test("F-EDIT-6 메모는 저장되지만 본문 글자에는 들어가지 않는다", async () => {
  const x = await ep("메모"), doc = { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "린", marks: [{ type: "memo", attrs: { id: "1", text: "나이 확인하기" } }] }, { type: "text", text: "이 웃었다." }] }] };
  await a.put(`${W}/episodes/${x}`, { version: 1, doc }); assert.equal(text(x), "린이 웃었다."); assert.deepEqual((await a.get(`${W}/episodes/${x}`)).doc, doc);
});
