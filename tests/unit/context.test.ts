import test from "node:test";
import assert from "node:assert/strict";
import { db, fakeScript, para, person, work } from "../helpers.ts";

const a = await person("w"), w = await a.post("/works", { title: "검은 용의 필경사", synopsis: "이름을 지우는 서고" }), W = `/works/${w.id}`, eps: string[] = [w.episodeId];
for (let i = 2; i <= 6; i++) eps.push((await a.post(`${W}/episodes`, { volumeId: w.volumeId, title: `${i}화` })).id);
const write = async (i: number, ...t: string[]) => { const e = await a.get(`${W}/episodes/${eps[i]}`); return (await a.put(`${W}/episodes/${eps[i]}`, { version: e.version, doc: para(...t) })).version as number; };
const add = (x: object) => a.post(`${W}/bible`, x).then((r) => r.id as string);
const sent = async (body: object) => { fakeScript.calls.length = 0; const { runId } = await a.post(`${W}/ai`, body); await work(); const c = fakeScript.calls[0]; return { text: c.parts.map((p) => ("text" in p ? p.text : "")).join("\n"), call: c, run: await a.get(`${W}/runs/${runId}`) }; };

test("F-BIBLE-3 F-BIBLE-6 F-BIBLE-7 F-WORK-3 초안 맥락에 미래 설정은 없고 비밀과 고정 규칙은 구분된다", async () => {
  await a.patch(W, { profile: { genre: "궁정 판타지", pov: "3인칭", style: "짧게 끊어 쓴다", banned: ["그리하여"], goal: 5000, models: {} } });
  const kal = await add({ kind: "character", name: "칼리안", description: "이름을 잃은 황제" });
  await add({ kind: "character", name: "린", aliases: ["필경사"], relations: [{ to: kal, label: "믿지 않는다" }], facts: [{ body: "스승은 병으로 죽었다고 믿는다", until: eps[2] }, { body: "왼손을 다쳤다", from: eps[1] }, { body: "미래정보-이름이 지워진다", from: eps[4] }, { body: "사실은 황족이다", secret: true }] });
  await add({ kind: "rule", name: "이름 지우기", description: "지워진 이름은 사람에게서도 지워진다", pinned: true }); await add({ kind: "event", name: "대화재", description: "서고가 불탔다", storyDate: "제국력 310년", reveal: eps[5] }); await add({ kind: "item", name: "관계없는 검", description: "나오면 안 됨" });
  await write(0, "린이 서고에 들어섰다."); await a.patch(`${W}/episodes/${eps[0]}`, { summary: "린이 서고지기가 되었다." }); await write(1, "두 번째 회차의 원문이다."); await a.patch(`${W}/volumes/${w.volumeId}`, { outline: "황도의 겨울" }); await a.patch(`${W}/episodes/${eps[2]}`, { outline: ["린이 대화재의 흔적을 본다", "칼리안을 만난다"] });
  await write(3, "미래정보-네 번째 회차 본문");
  const v = (await a.get(`${W}/episodes/${eps[2]}`)).version, { text, call, run } = await sent({ task: "draft", episodeId: eps[2], version: v, at: 0, chars: 3000, instruction: "긴장감 있게" });
  for (const has of ["스승은 병으로 죽었다고 믿는다", "왼손을 다쳤다", "사실(독자에게 아직 드러내지 말 것): 사실은 황족이다", "지워진 이름은 사람에게서도", "대화재 [", "짧게 끊어 쓴다", "그리하여", "린이 서고지기가 되었다", "두 번째 회차의 원문", "황도의 겨울", "1. 린이 대화재의 흔적", "칼리안에게 믿지 않는다", "긴장감 있게"]) assert.ok(text.includes(has), has);
  assert.match(text, /사건 대화재 \[.*\] \(독자에게 아직 드러내지 말 것\)/); assert.ok(!text.includes("미래정보"), "아직 오지 않은 설정과 회차가 새지 않는다"); assert.ok(!text.includes("나오면 안 됨"));
  assert.ok(!text.includes("example.test") && !call.system.includes("검은 용")); assert.ok("text" in call.parts[0] && call.parts[0].cache && !call.parts[0].text.includes("긴장감"), "바뀌지 않는 부분이 앞에 있다");
  const label = run.items.map((i: any) => `${i.label}${i.included ? "" : " 빠짐"}`); assert.ok(label.includes("이름 지우기") && label.includes("1화 「1화」 요약") && label.includes("2화 「2화」 원문"), "F-AI-11 참고 목록");
  const p = run.proposals[0]; assert.equal(p.kind, "episode"); assert.equal((await a.get(`${W}/episodes/${eps[2]}`)).version, v, "수락 전에는 원고가 그대로다");
});
test("F-AI-11 분량을 넘으면 오래된 회차부터 빼고 무엇을 뺐는지 남긴다", async () => {
  await a.patch(`${W}/episodes/${eps[0]}`, { summary: "가".repeat(9000) }); await write(1, "나".repeat(80_000)); await write(2, "다".repeat(1000)); const v = await write(3, "라라라.");
  const { run, text } = await sent({ task: "continue", episodeId: eps[3], version: v, at: 4, chars: 500 }); const out = run.items.filter((i: any) => !i.included); assert.deepEqual(out.map((i: any) => [i.label, i.reason]), [["1화 「1화」 요약", "분량 초과"]]); assert.ok(text.length < 100_000);
});
test("F-WORK-1 다른 작품의 설정과 원고는 맥락에 들어가지 않는다", async () => {
  const o = await a.post("/works", { title: "다른 작품" }), O = `/works/${o.id}`, e = await a.get(`${O}/episodes/${o.episodeId}`); const s = await a.put(`${O}/episodes/${o.episodeId}`, { version: e.version, doc: para("린은 웃었다.") });
  fakeScript.calls.length = 0; await a.post(`${O}/ai`, { task: "continue", episodeId: o.episodeId, version: s.version, at: 7, chars: 500 }); await work(); const t = JSON.stringify(fakeScript.calls[0].parts); assert.ok(!t.includes("황족") && !t.includes("필경사") && !t.includes("서고"));
  await a.post(`${O}/ai`, { task: "draft", episodeId: eps[0], version: 1, at: 0, chars: 500 }, 404);
});
test("조사 요청에는 원고와 설정을 보내지 않는다", async () => { const { text, call } = await sent({ task: "research", question: "조선의 야간 통금은?" }); assert.ok(text.includes("야간 통금") && !text.includes("서고")); assert.equal(call.tools, undefined); assert.equal(call.web, 5); });
