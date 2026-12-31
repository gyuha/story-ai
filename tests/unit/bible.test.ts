import test from "node:test";
import assert from "node:assert/strict";
import { db, para, person } from "../helpers.ts";
import { matcher } from "../../src/shared/mentions.ts";

const a = await person("w"), w = await a.post("/works", { title: "검은 용의 필경사" }), W = `/works/${w.id}`;
const eps: string[] = [w.episodeId];
for (let i = 2; i <= 6; i++) eps.push((await a.post(`${W}/episodes`, { volumeId: w.volumeId, title: `${i}화` })).id);
const write = (i: number, ...t: string[]) => a.get(`${W}/episodes/${eps[i]}`).then((e) => a.put(`${W}/episodes/${eps[i]}`, { version: e.version, doc: para(...t) }));
const add = (x: object) => a.post(`${W}/bible`, x).then((r) => r.id as string);

test("이름 찾기: 조사는 허용하고 다른 낱말 속 글자는 거른다", () => {
  const f = matcher([{ id: "l", name: "린", aliases: ["필경사", "린 아르벨"] }, { id: "k", name: "칼리안", aliases: [] }]), got = (t: string) => f(t).map((m) => t.slice(m.at, m.at + m.len)).join();
  assert.equal(got("어린 린은 흘린 잉크를 보았다. 린에게는 “린!” 필경사들도 린아르벨"), "린,린,린,필경사"); assert.equal(got("린 아르벨이 칼리안께서는"), "린 아르벨,칼리안"); assert.equal(got("칼리안느는 기린이다"), "");
});
test("F-BIBLE-1 F-BIBLE-2 F-BIBLE-6 설정을 별칭, 관계와 함께 등록한다", async () => {
  const k = await add({ kind: "character", name: "칼리안", aliases: ["황제", "황제", " "] });
  const l = await add({ kind: "character", name: "린", aliases: ["필경사"], description: "마지막 필경사", relations: [{ to: k, label: "섬기지만 믿지 않는다" }] });
  await add({ kind: "rule", name: "이름 지우기", description: "지워진 이름은 사람에게서도 지워진다", pinned: true });
  assert.deepEqual((await a.get(`${W}/bible/${k}`)).aliases, ["황제"]); assert.deepEqual((await a.get(`${W}/bible/${k}`)).inbound.map((r: any) => [r.name, r.label]), [["린", "섬기지만 믿지 않는다"]]);
  const o = await a.post("/works", { title: "다른 작품" }), x = (await a.post(`/works/${o.id}/bible`, { kind: "item", name: "검" })).id;
  await a.post(`${W}/bible`, { kind: "item", name: "잉크", relations: [{ to: x, label: "다른 작품" }] }, 400); await a.post(`${W}/bible`, { kind: "item", name: "잉크", facts: [{ body: "x", from: o.episodeId }] }, 400);
  await a.post(`${W}/bible`, { kind: "마법", name: "x" }, 400); assert.ok(l);
});
test("F-BIBLE-3 F-BIBLE-8 회차 시점의 설정만 보이고 AI 작업은 생기지 않는다", async () => {
  await write(0, "린이 서고에 앉았다."); await write(3, "린과 스승의 이야기."); await write(4, "린넨을 걸쳤다."); const n = db().prepare("SELECT count(*) FROM ai_runs").pluck().get();
  const list = (await a.get(`${W}/bible`)).entries, lin = list.find((e: any) => e.name === "린");
  await a.put(`${W}/bible/${lin.id}`, { ...lin, facts: [{ body: "스승이 병으로 죽었다고 믿는다", until: eps[2] }, { body: "이름이 지워졌음을 안다", from: eps[3] }, { body: "지운 사람은 린 자신", from: eps[5], secret: true }], looks: [{ name: "필경사 옷", until: eps[2] }, { name: "겨울 외투", from: eps[3] }] });
  const ref = async (i: number) => (await a.get(`${W}/episodes/${eps[i]}/reference`)).entries, f = (r: any[]) => r.find((e) => e.name === "린");
  const r0 = await ref(0), r3 = await ref(3); assert.deepEqual(f(r0).facts.map((x: any) => x.body), ["스승이 병으로 죽었다고 믿는다"]); assert.equal(f(r0).look.name, "필경사 옷"); assert.deepEqual(f(r3).facts.map((x: any) => x.body), ["이름이 지워졌음을 안다"]); assert.equal(f(r3).look.name, "겨울 외투");
  assert.ok(r0.some((e: any) => e.kind === "rule"), "고정한 규칙은 늘 보인다"); assert.equal(f(await ref(4)), undefined);
  await a.post(`${W}/episodes/${eps[0]}/exclusions`, { entryId: lin.id, excluded: true }); assert.equal(f(await ref(0)), undefined); await a.post(`${W}/episodes/${eps[0]}/exclusions`, { entryId: lin.id, excluded: false }); assert.ok(f(await ref(0)));
  assert.equal(db().prepare("SELECT count(*) FROM ai_runs").pluck().get(), n);
  await a.put(`${W}/bible/${lin.id}`, { ...lin, version: 2, facts: [{ body: "거꾸로", from: eps[4], until: eps[1] }] }, 400);
});
test("F-BIBLE-3 회차 순서를 바꾸면 유효 범위도 따라간다. 영구 삭제해도 미래 설정이 앞으로 새지 않는다", async () => {
  const e = await add({ kind: "term", name: "봉인", facts: [{ body: "봉인이 깨졌다", from: eps[5] }] }); await write(1, "봉인은 단단했다."); const facts = async () => (await a.get(`${W}/episodes/${eps[1]}/reference`)).entries.find((x: any) => x.id === e).facts.length; assert.equal(await facts(), 0);
  const s = await a.get(W), order = [eps[0], eps[5], eps[1], eps[2], eps[3], eps[4]]; await a.put(`${W}/structure`, { volumes: [{ id: s.volumes[0].id, episodes: order }] }); assert.equal(await facts(), 1); await a.put(`${W}/structure`, { volumes: [{ id: s.volumes[0].id, episodes: eps }] }); assert.equal(await facts(), 0);
  await a.del(`${W}/episodes/${eps[5]}`); assert.equal(await facts(), 0); await a.del(`${W}/episodes/${eps[5]}/forever`); assert.equal(await facts(), 0); assert.equal(db().prepare("SELECT from_episode_id FROM bible_facts WHERE body='봉인이 깨졌다'").pluck().get(), eps[4]);
});
test("F-BIBLE-4 복선의 심은 회차와 기한을 기록하고 늦은 것을 알린다", async () => {
  const { id } = await a.post(`${W}/foreshadows`, { title: "외발자국", status: "planted", planted: eps[0], due: eps[2] }); await a.post(`${W}/foreshadows`, { title: "마지막 책", status: "planted", planted: eps[0], due: eps[4] });
  const late = async () => (await a.get(`${W}/foreshadows`)).filter((f: any) => f.late).map((f: any) => f.title); assert.deepEqual(await late(), ["외발자국"]);
  await a.put(`${W}/foreshadows/${id}`, { title: "외발자국", status: "resolved", planted: eps[0], due: eps[2], resolved: eps[3] }); assert.deepEqual(await late(), []); await a.patch(`${W}/episodes/${eps[4]}`, { status: "done" }); assert.deepEqual(await late(), ["마지막 책"]);
});
test("F-BIBLE-5 작품, 권, 회차의 줄거리와 장면을 저장한다", async () => {
  await a.patch(W, { synopsis: "이름을 지우는 서고" }); await a.patch(`${W}/volumes/${w.volumeId}`, { outline: "황도의 겨울" }); await a.patch(`${W}/episodes/${eps[1]}`, { outline: ["자정의 서고", "황제의 부탁"] });
  const s = await a.get(W); assert.equal(s.synopsis, "이름을 지우는 서고"); assert.equal(s.volumes[0].outline, "황도의 겨울"); assert.deepEqual((await a.get(`${W}/episodes/${eps[1]}`)).outline, ["자정의 서고", "황제의 부탁"]);
});
test("F-BIBLE-7 사건을 작중 시간순으로 두고 인물과 공개 회차를 잇는다", async () => {
  const lin = (await a.get(`${W}/bible`)).entries.find((e: any) => e.name === "린").id; await add({ kind: "event", name: "스승의 죽음", storyOrder: 307, storyDate: "제국력 307년 겨울", reveal: eps[3], relations: [{ to: lin, label: "관련" }] }); await add({ kind: "event", name: "서고 설립", storyOrder: 210, storyDate: "제국력 210년" });
  const ev = (await a.get(`${W}/bible`)).entries.filter((e: any) => e.kind === "event").sort((x: any, y: any) => x.storyOrder - y.storyOrder); assert.deepEqual(ev.map((e: any) => e.name), ["서고 설립", "스승의 죽음"]);
  await write(0, "스승의 죽음, 린이 서고에 앉았다."); assert.equal((await a.get(`${W}/episodes/${eps[0]}/reference`)).entries.find((e: any) => e.name === "스승의 죽음").hidden, true); assert.equal(ev[1].reveal, eps[3]);
});
test("F-BIBLE-9 설정을 고치면 이전 내용이 남고 등장 회차가 빠짐없이 나온다", async () => {
  const id = await add({ kind: "item", name: "은빛 펜", appearance: "푸른 깃", facts: [{ body: "오른손에 쥔다" }] }); await write(1, "봉인은 은빛 펜으로 썼다."); await write(3, "은빛 펜을 잡은 린. 스승."); await write(4, "만년필이 놓였다. 린넨.");
  const e = await a.get(`${W}/bible/${id}`), r = await a.put(`${W}/bible/${id}`, { ...e, name: "만년필", facts: [{ id: e.facts[0].id, body: "왼손에 쥔다" }], note: "왼손으로 바꿈" });
  assert.deepEqual(r.episodes.map((x: any) => x.no), [2, 4, 5], "옛 이름과 새 이름이 나온 회차 모두"); const h = (await a.get(`${W}/bible/${id}`)).history; assert.equal(h[0].note, "왼손으로 바꿈"); assert.deepEqual([h[0].snapshot.name, h[0].snapshot.facts[0].body], ["은빛 펜", "오른손에 쥔다"]);
  await a.put(`${W}/bible/${id}`, { ...e, name: "늦은 저장" }, 409);
});
test("F-WORK-5 본문, 설정, 자료를 두 글자로도 찾고 휴지통은 뺀다", async () => {
  const hit = async (q: string) => (await a.get(`${W}/search?q=${encodeURIComponent(q)}`)).map((h: any) => `${h.kind}:${h.title}`);
  assert.deepEqual(await hit("황제"), ["bible:칼리안"]); assert.ok((await hit("린")).includes("bible:린")); assert.ok((await hit("은빛 펜으로")).includes("episode:2화")); assert.deepEqual(await hit("%"), []); assert.deepEqual(await hit('"'), []); assert.ok((await hit("서고".normalize("NFD"))).length);
  await a.del(`${W}/episodes/${eps[1]}`); assert.ok(!(await hit("은빛 펜으로")).length); assert.ok(!(await hit("봉인")).some((x: string) => x.startsWith("episode"))); await a.post(`${W}/episodes/${eps[1]}/restore`); assert.ok((await hit("은빛 펜으로")).length);
});
