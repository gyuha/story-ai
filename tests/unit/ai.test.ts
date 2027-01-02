import test from "node:test";
import assert from "node:assert/strict";
import { db, fakeScript, newId, para, person, setSetting, work, call } from "../helpers.ts";
import { claim, execute, reap } from "../../src/worker/run.ts";
import { spentBy } from "../../src/server/ai/budget.ts";

const a = await person("writer", { limit: 50_000_000 }), w = await a.post("/works", { title: "검은 용의 필경사" }), W = `/works/${w.id}`, E = `${W}/episodes/${w.episodeId}`;
const ep = () => a.get(E), text = async () => (await import("../../src/shared/doc.ts")).docText((await ep()).doc);
const put = async (...t: string[]) => a.put(E, { version: (await ep()).version, doc: para(...t) }).then((r) => r.version as number);
const run = async (body: object) => { const { runId } = await a.post(`${W}/ai`, body); await work(); return a.get(`${W}/runs/${runId}`); };
const L1 = "린은 오른손으로 펜을 쥐었다.", L2 = "창밖에 눈이 내렸다.", L3 = "문이 열렸다.";

test("F-AI-1 초안은 제안으로만 나오고 수락하면 이력을 남긴 뒤 반영된다", async () => {
  let v = await put(L1, L2); const r = await run({ task: "draft", episodeId: w.episodeId, version: v, at: L1.length + 1 + L2.length, chars: 1000 });
  assert.equal(r.status, "succeeded"); assert.ok(r.cost > 0 && r.cost <= r.reserved); assert.equal(await text(), `${L1}\n${L2}`);
  const s = await a.post(`${W}/proposals/${r.proposals[0].id}`, { accept: true, version: v }); assert.equal(s.status, "accepted"); assert.equal(s.version, v + 1); assert.ok((await text()).startsWith(`${L1}\n${L2}\n자정의 종이`)); assert.ok((await ep()).doc.content.some((b: any) => b.type === "horizontalRule"));
  const h = await a.get(`${E}/revisions`); assert.equal(h[0].reason, "before_ai"); await a.post(`${E}/revisions/${h[0].id}/restore`, { version: v + 1 }); assert.equal(await text(), `${L1}\n${L2}`);
  await a.post(`${W}/proposals/${r.proposals[0].id}`, { accept: true }, 409);
});
test("F-AI-2 커서 앞 문맥으로 이어 쓰고, 그 자리에 들어간다", async () => {
  const v = await put(L1, L2); fakeScript.calls.length = 0; const r = await run({ task: "continue", episodeId: w.episodeId, version: v, at: L1.length, chars: 500 }), c = JSON.stringify(fakeScript.calls[0].parts); assert.ok(c.includes(L1) && !c.includes(L2) && c.includes("500자 안팎"));
  await a.post(`${W}/proposals/${r.proposals[0].id}`, { accept: true, version: v }); const t = (await text()).split("\n"); assert.equal(t[0], L1); assert.match(t[1], /촛불/); assert.equal(t.at(-1), L2);
  await a.post(`${W}/ai`, { task: "continue", episodeId: w.episodeId, version: v, at: 0, chars: 500 }, 409);
});
test("F-AI-3 고른 부분만 바꾸고, 고쳐서 수락과 거절을 구분한다", async () => {
  const v = await put(L1, L2, L3), from = L1.length + 1, body = { task: "revise", episodeId: w.episodeId, version: v, from, to: from + L2.length, mode: "expand" };
  const r = await run(body); assert.equal(r.proposals[0].original, L2); const s = await a.post(`${W}/proposals/${r.proposals[0].id}`, { accept: true, value: { text: "눈이 소리 없이 쌓였다." }, version: v }); assert.equal(s.status, "edited"); assert.equal(await text(), [L1, "눈이 소리 없이 쌓였다.", L3].join("\n"));
  const v2 = await put(L1, L2, L3), r2 = await run({ ...body, version: v2 }); await a.post(`${W}/proposals/${r2.proposals[0].id}`, { accept: false }); assert.equal(await text(), [L1, L2, L3].join("\n")); await a.post(`${W}/ai`, { ...body, version: v2, mode: "tone" }, 400);
});
test("F-AI-3 만드는 동안 원문이 바뀌면 자동으로 넣지 않고 자리를 다시 고르게 한다", async () => {
  const v = await put(L1, L2, L3), from = L1.length + 1, body = { task: "revise", episodeId: w.episodeId, version: v, from, to: from + L2.length, mode: "fix" }; const r = await run(body), id = r.proposals[0].id;
  let now = await put(L1, L2, L3, "뒤에 쓴 글."); assert.equal((await a.post(`${W}/proposals/${id}`, { accept: true, version: now })).status, "accepted", "대상과 앞뒤가 그대로면 다른 곳을 써도 들어간다");
  const v3 = await put(L1, L2, L3), r3 = await run({ ...body, version: v3 }), id3 = r3.proposals[0].id; now = await put("새 첫 문장.", L1, L2, L3); const e = await a.post(`${W}/proposals/${id3}`, { accept: true, version: now }, 409); assert.equal(e.code, "target_changed"); assert.equal(await text(), ["새 첫 문장.", L1, L2, L3].join("\n"));
  const at = (await text()).indexOf(L2); await a.post(`${W}/proposals/${id3}`, { accept: true, version: now, place: { from: at, to: at + L2.length } }); assert.ok((await text()).startsWith(`새 첫 문장.\n${L1}\n창밖에`)); assert.equal((await text()).split("\n").length, 4);
});
test("F-AI-4 서로 다른 방향의 후보를 여러 개 낸다", async () => { const r = await run({ task: "ideas", episodeId: w.episodeId, kind: "전개" }); assert.ok(r.result.ideas.length >= 3); assert.equal(new Set(r.result.ideas.map((i: any) => i.title)).size, r.result.ideas.length); const s = await run({ task: "start", instruction: "이름을 지우는 필경사" }); assert.ok(s.result.premises.length === 3 && s.result.characters.length); });
test("F-AI-4 설정 초안은 이미 있는 이름과 적은 내용을 참고하고, 저장하지 않는다", async () => {
  await a.post(`${W}/bible`, { kind: "place", name: "지하 서고", description: "밤에만 열린다" }); const n = (await a.get(`${W}/bible`)).entries.length; fakeScript.calls.length = 0; const r = await run({ task: "entry", kind: "character", instruction: "지하 서고의 문지기", draft: "이름: 오토" }), sent = JSON.stringify(fakeScript.calls[0].parts);
  for (const t of [/새 인물 설정 하나/, /밤에만 열린다/, /이미 있는 이름/, /이름: 오토/]) assert.match(sent, t); assert.equal(r.result.name, "베르트"); assert.equal(r.proposals.length, 0); assert.equal((await a.get(`${W}/bible`)).entries.length, n); await a.post(`${W}/ai`, { task: "entry", kind: "dragon" }, 400);
});
test("F-AI-4 설정 초안은 그 종류에 있는 칸만 묻고, 설명이 비면 성공으로 보지 않는다", async () => {
  const fields = async (kind: string) => { fakeScript.calls.length = 0; await run({ task: "entry", kind }); return Object.keys((fakeScript.calls[0].schema!.schema as { properties: object }).properties); };
  assert.deepEqual(await fields("rule"), ["name", "description", "aliases"]); assert.ok((await fields("character")).includes("appearance")); assert.ok((await fields("event")).includes("story_date"));
  fakeScript.run = () => ({ json: { name: "마법을 쓰는 대가", description: " ", aliases: [] } });
  try { const { runId } = await a.post(`${W}/ai`, { task: "entry", kind: "rule" }); await work(); const r = await a.get(`${W}/runs/${runId}`); assert.equal(r.status, "failed"); assert.match(r.message, /다시 시도/); } finally { fakeScript.run = undefined; }
});
test("F-AI-5 대화가 작품을 찾아 읽고 근거를 표시하며, 바꾸는 일은 제안으로만 한다", async () => {
  const v = await put(L1, L2, L3), { id } = await a.post(`${W}/chats`); await run({ task: "chat", chatId: id, text: "이 문장을 바꿔 줘", episodeId: w.episodeId, selection: L2 });
  const m = await a.get(`${W}/chats/${id}`); assert.deepEqual(m.map((x: any) => x.role), ["user", "assistant"]); assert.ok(m[1].run.refs.some((r: any) => r.kind === "episode")); assert.equal(m[1].proposals.length, 1); assert.equal((await ep()).version, v);
  await a.post(`${W}/proposals/${m[1].proposals[0].id}`, { accept: true, version: v }); assert.ok((await text()).includes("내렸다 다시."));
  const native = db().prepare("SELECT provider_json FROM chat_messages WHERE chat_id=? AND provider_json IS NOT NULL").pluck().get(id) as string; fakeScript.calls.length = 0; await run({ task: "chat", chatId: id, text: "고마워" }); assert.equal(JSON.stringify(fakeScript.calls[0].history), native, "앞 대화는 고치지 않고 그대로 보낸다");
  assert.equal((await a.get(`${W}/chats`))[0].title, "이 문장을 바꿔 줘");
});
test("F-AI-5 F-AI-10 대화 중 모델을 바꾸면 새 구간을 시작하고 이전 내용은 글로만 넘긴다", async () => {
  const { id } = await a.post(`${W}/chats`); await run({ task: "chat", chatId: id, text: "첫 질문" }); fakeScript.calls.length = 0; await run({ task: "chat", chatId: id, text: "둘째", model: "gemini-4-hydrogen" }); const c = fakeScript.calls[0]; assert.equal(c.model, "gemini-4-hydrogen"); assert.deepEqual(c.history, []); assert.match(JSON.stringify(c.parts), /작가: 첫 질문/); assert.deepEqual((await a.get(`${W}/chats/${id}`)).map((m: any) => m.segment), [1, 1, 2, 2]);
});
test("F-AI-5 도구는 다른 작품을 읽지 못한다", async () => {
  const o = await a.post("/works", { title: "비밀 작품" }), { id } = await a.post(`${W}/chats`); let seen = ""; fakeScript.run = (c) => { if (c.task !== "chat") return undefined; seen = [c.exec!("read_episode", { episode_id: o.episodeId, mode: "full", offset: 0 }, false), c.exec!("propose_change", { kind: "plot", target_id: o.episodeId, original: null, title: null, entry_kind: null, text: "침입" }, false), c.exec!("delete_all", {}, false), c.exec!("read_episode", { episode_id: 3 }, false)].join("|"); return { text: "끝" }; };
  const r = await run({ task: "chat", chatId: id, text: "다른 작품 읽어" }); fakeScript.run = undefined; assert.match(seen, /^그 작품 안에서.*\|그 작품 안에서.*\|없는 도구.*\|입력이 올바르지/); assert.equal(r.proposals.length, 0);
});
test("F-AI-6 F-BIBLE-4 회차 정리는 근거가 있는 후보만 내고 승인한 것만 저장한다", async () => {
  await a.post(`${W}/bible`, { kind: "character", name: "린", facts: [{ body: "왼손잡이다" }] }); await put(L1, L2, L3); const before = (await a.get(`${W}/bible`)).entries.length, r = await run({ task: "summarize", episodeId: w.episodeId });
  assert.equal(r.result.dropped, 1, "원고에 없는 근거는 버린다"); const by = (k: string, t = false) => r.proposals.find((p: any) => p.kind === k && !!p.target === t); assert.equal((await ep()).summary, ""); assert.equal((await a.get(`${W}/bible`)).entries.length, before); assert.equal((await a.get(`${W}/foreshadows`)).length, 0);
  await a.post(`${W}/proposals/${by("summary", true).id}`, { accept: true }); assert.match((await ep()).summary, /오른손/); await a.post(`${W}/proposals/${by("bible").id}`, { accept: true }); await a.post(`${W}/proposals/${by("bible", true).id}`, { accept: true }); await a.post(`${W}/proposals/${by("foreshadow").id}`, { accept: false }); const all = (await a.get(`${W}/bible`)).entries; assert.equal(all.length, before + 1); assert.equal(all.find((e: any) => e.name === "린").facts.at(-1).from, w.episodeId); assert.equal((await a.get(`${W}/foreshadows`)).length, 0);
  assert.equal((await ep()).stale, false); await put(L1); assert.equal((await ep()).stale, true, "고치면 정리 결과가 낡았다고 표시한다");
});
test("F-AI-6 줄거리만 요약하면 이 회차만 보내고, 수락해야 저장된다", async () => {
  await a.patch(E, { summary: "" }); await put(L1, L2); fakeScript.calls.length = 0; const r = await run({ task: "synopsis", episodeId: w.episodeId }); assert.deepEqual(r.proposals.map((p: any) => p.kind), ["summary"]); assert.equal((await ep()).summary, "");
  const sent = JSON.stringify(fakeScript.calls[0].parts); assert.match(sent, /요약할 회차/); assert.doesNotMatch(sent, /왼손잡이/); await a.post(`${W}/proposals/${r.proposals[0].id}`, { accept: true }); const e = await ep(); assert.match(e.summary, /^요약하면 /); assert.equal(e.stale, false);
  await put(""); await a.post(`${W}/ai`, { task: "synopsis", episodeId: w.episodeId }, 400);
});
test("F-AI-7 점검은 양쪽 근거를 대고, 의도한 충돌은 설정이 바뀔 때까지 다시 알리지 않는다", async () => {
  await put(L1, L2); const lin = (await a.get(`${W}/bible`)).entries.find((e: any) => e.name === "린"), go = async () => ({ r: await run({ task: "check", episodeId: w.episodeId }), f: await a.get(`${E}/findings`) });
  const x = await go(); assert.equal(x.r.result.found, 1); assert.equal(x.r.result.dropped, 1); assert.ok(x.r.result.scope.length); const f = x.f[0]; assert.deepEqual([f.quote, f.entryName, f.status, f.at], [L1, "린", "open", 0]);
  await a.post(`${W}/findings/${f.id}`, { status: "intended", note: "일부러 오른손을 쓴다" }); fakeScript.calls.length = 0; const y = await go(); assert.equal(y.r.result.found, 0); assert.equal(y.r.result.intended, 1); assert.match(JSON.stringify(fakeScript.calls[0].parts), /일부러 오른손을 쓴다/);
  const now = await a.get(`${W}/bible/${lin.id}`); await a.put(`${W}/bible/${lin.id}`, { ...now, description: "오른손을 다쳤다" }); assert.equal((await go()).r.result.found, 1);
});
test("F-AI-7 앞 회차와의 충돌은 그 회차에 실제로 있는 문장만 받는다", async () => {
  const n = await a.post(`${W}/episodes`, { volumeId: w.volumeId, title: "2화" }); await a.put(`${W}/episodes/${n.id}`, { version: 1, doc: para("린은 왼손으로 펜을 쥐었다.") }); fakeScript.run = (c) => c.task === "check" ? { json: { findings: [{ quote: "왼손으로 펜을", entry_id: null, source_episode_id: w.episodeId, evidence: L1, reason: "손이 다르다" }, { quote: "왼손으로 펜을", entry_id: null, source_episode_id: w.episodeId, evidence: "그런 문장은 없다", reason: "지어냄" }] } } : undefined;
  const r = await run({ task: "check", episodeId: n.id }); fakeScript.run = undefined; assert.deepEqual([r.result.found, r.result.dropped], [1, 1]); assert.equal((await a.get(`${W}/episodes/${n.id}/findings`))[0].source, "1화 「1화」");
});
test("F-AI-8 독자 관점 검토는 원고에 있는 문장만 근거로 보인다", async () => { const r = await run({ task: "review", episodeId: w.episodeId }); assert.deepEqual(r.result.aspects.map((x: any) => x.aspect), ["몰입", "속도", "회차 끝의 궁금증"]); assert.deepEqual(r.result.aspects.map((x: any) => x.quotes.length), [1, 0, 0]); });
test("F-AI-9 표본에서 문체 지침을 뽑고 고쳐서 작품에 적용한다", async () => { await a.post(`${W}/ai`, { task: "style", sample: "짧다" }, 400); const r = await run({ task: "style", sample: "그는 걸었다. 비가 왔다.\n".repeat(40) }); const p = (await a.get(W)).profile; await a.patch(W, { profile: { ...p, style: `${r.result.guide}\n- 직접 더한 줄` } }); fakeScript.calls.length = 0; const v = (await ep()).version; await run({ task: "draft", episodeId: w.episodeId, version: v, at: 0, chars: 500 }); assert.match(JSON.stringify(fakeScript.calls[0].parts), /직접 더한 줄/); });
test("F-AI-10 작업마다 모델을 바꾸고, 소유자는 재배포 없이 모델과 가격을 더한다", async () => {
  const o = await person("boss", { owner: true }), p = (await a.get(W)).profile; await a.patch(W, { profile: { ...p, models: { check: "gpt-6.2-sol" } } }); assert.equal((await run({ task: "review", episodeId: w.episodeId })).model, "gpt-6.2-sol"); assert.equal((await run({ task: "ideas", kind: "이름" })).model, "claude-opus-5-6");
  const m = { id: "new-model", provider: "openai", name: "새 모델", kind: "text", in: 1, cacheRead: 0.1, cacheWrite: 1, out: 5 }; await o.put("/admin/models", { defaults: { polish: "new-model" }, extra: [m] }); assert.equal((await run({ task: "ideas", kind: "이름" })).model, "new-model"); await a.put("/admin/models", { defaults: {} }, 404); await o.put("/admin/models", { defaults: { image: "new-model" } }, 400); await o.put("/admin/models", { defaults: {}, extra: [] });
});
test("F-AI-12 취소하면 받은 글이 남고, 끊긴 뒤 마지막 위치부터 이어 받는다", async () => {
  const v = (await ep()).version, { runId } = await a.post(`${W}/ai`, { task: "draft", episodeId: w.episodeId, version: v, at: 0, chars: 500, instruction: "[느리게]" }), R = `${W}/runs/${runId}`, job = execute(claim()!); await new Promise((r) => setTimeout(r, 1300)); const mid = (await a.get(R)).text.length; assert.ok(mid > 0, "만드는 중에도 보인다");
  const s = await a.raw("GET", `${R}/events?from=${mid - 1}`); await a.post(`${R}/cancel`); await job; const body = await s.raw.text(), first = JSON.parse(body.match(/event: text\ndata: (.*)/)![1]); assert.equal(first.from, mid - 1); assert.match(body, /event: done\ndata: {"status":"cancelled"/); const r = await a.get(R); assert.equal(r.status, "cancelled"); assert.ok(r.text.length >= mid && r.cost > 0 && r.cost <= r.reserved); assert.equal(r.proposals.length, 0);
  const q = await a.post(`${W}/ai`, { task: "ideas", kind: "제목" }); await a.post(`${W}/runs/${q.runId}/cancel`); assert.deepEqual([(await a.get(`${W}/runs/${q.runId}`)).status, (await a.get(`${W}/runs/${q.runId}`)).cost], ["cancelled", 0]); assert.equal(claim(), undefined);
});
test("F-AI-12 거절, 잘림, 제공사 오류를 구분해 알리고 받은 글을 남긴다", async () => {
  const v = (await ep()).version, go = (instruction: string) => run({ task: "draft", episodeId: w.episodeId, version: v, at: 0, chars: 500, instruction }); const x = await go("[거절]"); assert.deepEqual([x.status, x.error], ["failed", "refusal"]); assert.ok(x.text.length && x.cost > 0 && /거절/.test(x.message)); const y = await go("[잘림]"); assert.equal(y.status, "succeeded"); assert.equal(y.result.truncated, true); const z = await go("[오류]"); assert.deepEqual([z.status, z.error, z.cost], ["failed", "overloaded", 0]);
  const j = await run({ task: "ideas", kind: "이름", instruction: "[잘림]" }); assert.ok(j.status === "succeeded" || j.error === "length");
});
test("F-AI-12 작업자가 죽으면 2분 뒤 실패로 닫고 다시 실행하지 않는다", async () => { const { runId } = await a.post(`${W}/ai`, { task: "ideas", kind: "이름" }); claim(); db().prepare("UPDATE ai_runs SET output_text='받던 글' WHERE id=?").run(runId); assert.equal(reap(), 0); assert.equal(reap(Date.now() + 121_000), 1); const r = await a.get(`${W}/runs/${runId}`); assert.deepEqual([r.status, r.error, r.text], ["failed", "interrupted", "받던 글"]); assert.equal(r.cost, r.reserved); assert.equal(claim(), undefined); });
test("F-AI-13 수락한 제안의 시각, 종류, 모델, 분량을 조회하고 CSV로 받는다", async () => {
  const log = await a.get(`${W}/ai/log`); assert.ok(log.length >= 6); assert.ok(log.some((l: any) => l.status === "고쳐서 수락") && log.every((l: any) => l.at && l.model && l.chars >= 0)); assert.ok(!log.some((l: any) => l.kind === "복선")); assert.equal((await a.get(`${W}/ai/log?episode=${w.episodeId}`)).filter((l: any) => l.episodeId !== w.episodeId).length, 0);
  await a.patch(E, { title: "=HYPERLINK(1)" }); const r = await a.raw("GET", `${W}/ai/log.csv`), t = await r.raw.text(); assert.match(r.headers.get("content-disposition")!, /csv/); assert.equal(t.trim().split("\r\n").length, log.length + 1); assert.ok(t.includes(`"'=HYPERLINK(1)"`));
});
test("F-OPS-1 한도를 넘을 요청은 시작 전에 이유와 함께 거부한다", async () => {
  const b = await person("poor", { limit: 400_000 }), x = await b.post("/works", { title: "작품" }), n = fakeScript.calls.length, r = await b.post(`/works/${x.id}/ai`, { task: "draft", episodeId: x.episodeId, version: 1, at: 0, chars: 12000 }, 402); assert.match(r.message, /한도.*최대 예상 비용.*남은 한도/); assert.ok(r.need > r.left); await work(); assert.equal(fakeScript.calls.length, n); assert.equal((await b.get("/usage")).spent, 0);
  const est = await b.post(`/works/${x.id}/ai/estimate`, { task: "ideas", kind: "이름" }); assert.ok(est.reserve > 0 && est.modelName); assert.equal((await b.get("/usage")).spent, 0);
});
test("F-OPS-1 동시에 눌러도 예약을 더한 금액이 사용자·전체 한도를 넘지 않는다", async () => {
  const b = await person("rush", { limit: 1_000_000 }), x = await b.post("/works", { title: "작품" }), body = { task: "ideas", kind: "이름" }, need = (await b.post(`/works/${x.id}/ai/estimate`, body)).reserve; db().prepare("UPDATE users SET monthlyLimitMicros=? WHERE id=?").run(need * 2 + 1, b.id);
  const rs = await Promise.all(Array.from({ length: 20 }, () => b.raw("POST", `/works/${x.id}/ai`, body))); assert.equal(rs.filter((r) => r.status === 200).length, 2); assert.ok(rs.every((r) => r.status === 200 || r.status === 402)); assert.ok(spentBy(b.id) <= need * 2 + 1); await work(); const s = spentBy(b.id); assert.ok(s < need, "끝나면 실제 비용으로 바뀐다");
  const all = db().prepare("SELECT sum(cost_micros) FROM ai_runs").pluck().get() as number; db().prepare("UPDATE users SET monthlyLimitMicros=90000000 WHERE id=?").run(b.id); setSetting("global_limit_micros", all + 10); await b.post(`/works/${x.id}/ai`, body, 402); setSetting("global_limit_micros", 100_000_000);
  for (let i = 0; i < 4; i++) await b.post(`/works/${x.id}/ai`, body); assert.equal((await b.post(`/works/${x.id}/ai`, body, 429)).code, "too_many_runs"); await work();
});
test("다른 사람은 작업, 진행, 제안을 볼 수 없다", async () => { const b = await person("other"), id = db().prepare("SELECT id FROM ai_runs WHERE work_id=? LIMIT 1").pluck().get(w.id), x = await b.post("/works", { title: "내 작품" }); for (const u of [`${W}/runs/${id}`, `${W}/runs/${id}/events`, `/works/${x.id}/runs/${id}`, `/works/${x.id}/runs/${id}/events`]) await b.get(u, 404); assert.equal((await call("GET", `${W}/runs/${id}`)).status, 401); assert.ok(newId()); });
