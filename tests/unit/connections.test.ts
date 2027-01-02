import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { db, fakeScript, person, setSetting, work } from "../helpers.ts";
import { makeSealKey, publicOf, seal, unseal } from "../../src/server/ai/seal.ts";
import { guarded, isPublic } from "../../src/server/ai/net.ts";
import { sdk } from "../../src/server/ai/providers/sdk.ts";
import { CHAT_TOOLS, TASKS } from "../../src/server/ai/prompts.ts";
import { check, list, read, unlock } from "../../src/worker/check.ts";
import { announce } from "../../src/worker/run.ts";
import type { Call, Hooks, Usage } from "../../src/server/ai/types.ts";
import type { Conn } from "../../src/server/ai/connections.ts";

process.env.AI_KEY_SECRET = makeSealKey(); announce();
const KEY = "sk-test-0123456789abcd", a = await person("writer", { limit: 0 }), b = await person("other"), o = await person("boss", { owner: true }), w = await a.post("/works", { title: "내 키로 쓰는 작품" }), W = `/works/${w.id}`;
const run = async (body: object) => { const { runId } = await a.post(`${W}/ai`, body); await work(); return a.get(`${W}/runs/${runId}`); };
const row = (id: string) => db().prepare("SELECT * FROM ai_connections WHERE id=?").get(id) as Conn;
const conn = async (id: string, p = a) => (await p.get("/ai")).connections.find((c: any) => c.id === id);

test("키는 공개 키로 잠그고, 연결 정보가 바뀌면 열리지 않는다", () => {
  const k = makeSealKey(), s = seal(publicOf(k), KEY, "a|b"); assert.ok(!s.includes(KEY)); assert.equal(unseal(k, s, "a|b"), KEY); assert.notEqual(seal(publicOf(k), KEY, "a|b"), s);
  assert.throws(() => unseal(k, s, "a|c")); assert.throws(() => unseal(makeSealKey(), s, "a|b"));
});
test("F-AI-10 내 키로 연결하면 모델 목록을 받고, 켠 모델만 고를 수 있다", async () => {
  const { id } = await a.post("/ai/connections", { provider: "mistral", key: KEY }); assert.equal((await conn(id)).status, "checking"); assert.equal(await check(), true); assert.equal(await check(), false);
  const c = await conn(id); assert.deepEqual([c.status, c.name, c.hint, c.models.map((m: any) => m.on)], ["ok", "내 Mistral", "abcd", [false, false]]); assert.ok(!JSON.stringify(await a.get("/ai")).includes(KEY)); assert.ok(!JSON.stringify(row(id)).includes(KEY)); assert.equal((await unlock(row(id))).apiKey, KEY);
  const ref = `${id}/test-writer`, ids = async () => (await a.get(`${W}/ai/options`)).models.map((m: any) => m.id); assert.ok(!(await ids()).includes(ref)); await a.post(`${W}/ai`, { task: "ideas", kind: "이름", model: ref }, 400);
  await a.put(`/ai/connections/${id}/models`, { id: "test-writer", on: true }); assert.ok((await ids()).includes(ref)); await a.put("/ai/defaults", { defaults: { polish: ref } });
  fakeScript.calls.length = 0; const r = await run({ task: "ideas", kind: "이름" }); assert.deepEqual([r.status, r.model, r.modelName, r.cost, fakeScript.calls[0].model], ["succeeded", "test-writer", "시험 작가 (내 Mistral)", null, "test-writer"]);
  await a.post(`/ai/connections/${id}/check`); await check(); assert.equal((await conn(id)).models.find((m: any) => m.id === "test-writer").on, true, "다시 확인해도 켠 것은 그대로다");
  await a.put(`/ai/connections/${id}/models`, { id: "test-writer", on: false }); assert.ok(!(await ids()).includes(ref)); assert.equal((await a.get(`${W}/ai/options`)).groups.find((g: any) => g.id === "polish").model, "claude-opus-5-6", "끈 모델은 기본값에서도 빠진다"); await a.del(`/ai/connections/${id}`);
});
test("F-AI-10 서버가 제공하는 모델도 끌 수 있고, 꺼 둔 모델로는 보내지 않는다", async () => {
  await a.put("/ai/server-models", { id: "claude-opus-5-6", on: false }); const e = await a.post(`${W}/ai`, { task: "ideas", kind: "이름" }, 409); assert.equal(e.code, "model_off"); await a.post(`${W}/ai`, { task: "ideas", kind: "이름", model: "claude-opus-5-6" }, 400);
  assert.ok((await b.get("/ai")).server.every((m: any) => m.on), "다른 사람의 목록은 그대로다"); await a.put("/ai/server-models", { id: "claude-opus-5-6", on: true }); await a.put("/ai/server-models", { id: "없는 모델", on: false }, 404);
});
test("F-OPS-1 내 키로 쓴 비용은 한도에서 빼고 따로 센다", async () => {
  await a.post(`${W}/ai`, { task: "ideas", kind: "이름" }, 402); const { id } = await a.post("/ai/connections", { provider: "xai", key: KEY, name: "내 그록" }); await check(); await a.put(`/ai/connections/${id}/models`, { id: "test-small", on: true });
  const r = await run({ task: "ideas", kind: "이름", model: `${id}/test-small` }); assert.ok(r.cost > 0 && r.reserved > 0, "제공사가 가격을 알려 주면 비용을 보여 준다"); const u = await a.get("/usage"); assert.deepEqual([u.spent, u.byTask], [0, []]); assert.ok(u.own >= r.cost); assert.equal((await o.get("/usage")).all, 0);
  await a.del(`/ai/connections/${id}`); const old = await a.get(`${W}/runs/${r.id}`); assert.equal(old.modelName, "test-small (끊은 연결)"); assert.equal((await a.get("/usage")).own, u.own, "끊어도 기록은 남는다");
});
test("F-AI-5 F-AI-10 같은 모델도 연결이 다르면 대화 원문을 이어 보내지 않는다", async () => {
  const two = []; for (const name of ["하나", "둘"]) { const { id } = await a.post("/ai/connections", { provider: "openai", key: KEY, name }); await check(); await a.put(`/ai/connections/${id}/models`, { id: "test-writer", on: true }); two.push(`${id}/test-writer`); }
  const { id } = await a.post(`${W}/chats`); for (const model of [two[0], two[0], two[1]]) { fakeScript.calls.length = 0; await run({ task: "chat", chatId: id, text: "질문", model }); } assert.deepEqual(fakeScript.calls[0].history, []); assert.deepEqual((await a.get(`${W}/chats/${id}`)).map((m: any) => m.segment), [1, 1, 1, 1, 2, 2]);
  await a.post(`${W}/ai`, { task: "research", question: "통금", model: two[0] }, 400); for (const r of two) await a.del(`/ai/connections/${r.split("/")[0]}`);
});
test("F-AI-10 잘못된 키와 끊긴 연결은 이유를 알리고, 남의 연결은 볼 수 없다", async () => {
  const { id } = await a.post("/ai/connections", { provider: "groq", key: "bad-key-0123456789" }); await check(); const c = await conn(id); assert.equal(c.status, "failed"); assert.match(c.message, /키를 거부/); await a.put(`/ai/connections/${id}/key`, { key: KEY }); await check(); assert.equal((await conn(id)).status, "ok");
  for (const [m, u, x] of [["DELETE", "", undefined], ["POST", "/check", {}], ["PUT", "/key", { key: KEY }], ["PUT", "/models", { id: "test-writer", on: true }], ["POST", "/models", { id: "x" }]] as const) assert.equal((await b.raw(m, `/ai/connections/${id}${u}`, x)).status, 404, `${m} ${u}`);
  await a.put(`/ai/connections/${id}/models`, { id: "test-writer", on: true }); const other = await b.post("/works", { title: "남의 작품" }); await b.post(`/works/${other.id}/ai`, { task: "ideas", kind: "이름", model: `${id}/test-writer` }, 400);
  const { runId } = await a.post(`${W}/ai`, { task: "ideas", kind: "이름", model: `${id}/test-writer` }); await a.del(`/ai/connections/${id}`); await work(); const r = await a.get(`${W}/runs/${runId}`); assert.deepEqual([r.status, r.error], ["failed", "no_key"]); assert.match(r.message, /내 AI/);
});
test("F-AI-10 목록에 없는 모델을 직접 더하고 뺀다", async () => {
  const { id } = await o.post("/ai/connections", { provider: "compatible", name: "내 올라마", url: "http://localhost:11434/v1/" }); await check(); const M = `/ai/connections/${id}/models`; await o.post(M, { id: "qwen/내-모델:8b" }); await o.post(M, { id: "qwen/내-모델:8b" }, 400); await o.post(`/ai/connections/${id}/check`); await check();
  const c = await conn(id, o); assert.deepEqual([c.url, c.hasKey, c.models[0].id, c.models[0].on], ["http://localhost:11434/v1", false, "qwen/내-모델:8b", true]); await o.del(`${M}?id=${encodeURIComponent("qwen/내-모델:8b")}`); assert.equal((await conn(id, o)).models.length, 2);
  await a.post("/ai/connections", { provider: "compatible", name: "안쪽", url: "http://localhost:11434/v1" }, 400); for (const url of ["ftp://x.test", "https://u:p@x.test", "https://x.test/?k=1", "x"]) await o.post("/ai/connections", { provider: "compatible", url }, 400); await a.post("/ai/connections", { provider: "openai" }, 400);
  setSetting("ai_seal", null); assert.equal((await a.post("/ai/connections", { provider: "openai", key: KEY }, 503)).code, "seal_missing"); announce();
});

test("초대받은 사람의 연결은 내부망에 닿지 않는다", async () => {
  for (const ip of ["127.0.0.1", "10.1.2.3", "172.20.0.1", "192.168.0.5", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "::ffff:127.0.0.1", "fd00::1", "fe80::1", "2002:7f00:1::", "64:ff9b::7f00:1"]) assert.equal(isPublic(ip), false, ip); for (const ip of ["1.1.1.1", "2606:4700:4700::1111"]) assert.equal(isPublic(ip), true, ip);
  for (const u of ["https://127.0.0.1/v1", "https://[::1]/v1", "https://2130706433/v1", "http://example.com/v1"]) await assert.rejects(guarded(false)(u), (e: any) => e.code === "blocked_url", u);
  await assert.rejects(guarded(false)("https://localhost:58443/v1"), (e: any) => e.cause?.code === "blocked_url", "이름이 내부 주소를 가리켜도 막는다");
});

// ── 실제 SDK를 로컬 서버에 붙여 본다. 외부로는 나가지 않는다. ──
type Answer = { status?: number; json?: object; sse?: object[]; location?: string }; let queue: Answer[] = []; const got: { url: string; body: any; headers: http.IncomingHttpHeaders }[] = [];
const srv = http.createServer((q, s) => { const d: Buffer[] = []; q.on("data", (x) => d.push(x)); q.on("end", () => { const t = Buffer.concat(d).toString(); got.push({ url: q.url!, body: t ? JSON.parse(t) : undefined, headers: q.headers }); const x = queue.shift() ?? { status: 500, json: {} };
  if (x.location) { s.writeHead(302, { location: x.location }); return s.end(); } if (x.json) { s.writeHead(x.status ?? 200, { "content-type": "application/json" }); return s.end(JSON.stringify(x.json)); } s.writeHead(200, { "content-type": "text/event-stream" }); for (const e of x.sse!) s.write(`data: ${JSON.stringify(e)}\n\n`); s.end("data: [DONE]\n\n"); }); });
await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r)); test.after(() => { srv.closeAllConnections(); srv.close(); });
const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`, start = (...x: Answer[]) => { queue = x; got.length = 0; };
const hooks = (allow = true) => { const u: Usage[] = [], t: string[] = []; return { u, t, h: { signal: new AbortController().signal, onText: (x) => t.push(x), allow: () => allow, usage: (x) => u.push(x) } satisfies Hooks }; };
const call = (x: Partial<Call>): Call => ({ task: "draft", model: "m1", effort: "low", system: "규칙", history: [], parts: [{ text: "고정" }, { text: "요청" }], maxOutput: 900, maxSteps: 1, ...x });
const chat = (delta: object[], finish = "stop"): Answer => ({ sse: [...delta.map((d) => ({ id: "c", object: "chat.completion.chunk", created: 1, model: "m1", choices: [{ index: 0, delta: d, finish_reason: null }] })), { id: "c", object: "chat.completion.chunk", created: 1, model: "m1", choices: [{ index: 0, delta: {}, finish_reason: finish }], usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120, prompt_tokens_details: { cached_tokens: 30 } } }] });
const P = sdk("compatible", { baseURL: `${base}/v1`, apiKey: "k", fetch: guarded(true) });
test("AI SDK: 호환 서버에 보내고 글, 사용량, 생각을 나눠 받는다", async () => {
  start(chat([{ role: "assistant", content: "<think>고민</think>" }, { content: "자정의 " }, { content: "종" }])); const x = hooks(), r = await P.run(call({ parts: [{ text: "요청" }, { data: "QUJD", mime: "image/png" }] }), x.h), q = got[0];
  assert.deepEqual([q.url, q.headers.authorization, q.body.model, q.body.max_tokens, q.body.messages[0].role, q.body.messages[0].content, q.body.reasoning_effort], ["/v1/chat/completions", "Bearer k", "m1", 900, "system", "규칙", undefined]); assert.equal(q.body.messages[1].content[1].image_url.url, "data:image/png;base64,QUJD");
  assert.deepEqual([r.stop, r.text.trim(), x.t.join("").trim()], ["end", "자정의 종", "자정의 종"]); assert.deepEqual(x.u, [{ input: 70, cacheRead: 30, cacheWrite: 0, output: 20, searches: 0 }]);
  start(chat([{ content: "잘" }], "length")); assert.equal((await P.run(call({}), hooks().h)).stop, "length"); start(chat([{ content: "" }], "content_filter")); assert.equal((await P.run(call({}), hooks().h)).stop, "refusal"); start(); assert.equal((await P.run(call({}), hooks(false).h)).stop, "budget"); assert.equal(got.length, 0);
});
test("AI SDK: 도구를 쓰고, 다음 질문에 원문을 그대로 이어 보낸다", async () => {
  const use = chat([{ role: "assistant", tool_calls: [{ index: 0, id: "t1", type: "function", function: { name: "search_work", arguments: "{\"query\":\"린\"}" } }] }], "tool_calls"); start(use, chat([{ content: "찾았습니다" }])); const calls: unknown[] = [], x = hooks();
  const r = await P.run(call({ tools: CHAT_TOOLS, maxSteps: 4, exec: (n, i, last) => { calls.push([n, i, last]); return "결과"; } }), x.h); assert.deepEqual(calls, [["search_work", { query: "린" }, false]]); assert.equal(r.text, "찾았습니다"); assert.equal(x.u.length, 2); assert.equal(got[0].body.tools.length, CHAT_TOOLS.length);
  const sent = got[1].body.messages; assert.deepEqual(sent.slice(0, 2), got[0].body.messages); assert.deepEqual([sent[2].tool_calls[0].id, sent[3]], ["t1", { role: "tool", tool_call_id: "t1", content: "결과" }]);
  start(chat([{ content: "네" }])); await P.run(call({ history: JSON.parse(JSON.stringify(r.native)), tools: CHAT_TOOLS, parts: [{ text: "고마워" }] }), hooks().h); assert.deepEqual(got[0].body.messages.slice(0, 4), sent); assert.equal(got[0].body.messages.at(-1).content, "고마워");
});
test("AI SDK: 형식을 지정하고, 받지 않는 모델에는 글로 부탁하며, 모양이 틀리면 버린다", async () => {
  const schema = TASKS.ideas.schema!, good = "{\"ideas\":[{\"title\":\"가\",\"body\":\"나\",\"risk\":\"\"}]}"; start(chat([{ content: good }])); assert.deepEqual((await P.run(call({ schema }), hooks().h)).json, JSON.parse(good)); assert.equal(got[0].body.response_format.type, "json_schema");
  start({ status: 400, json: { error: { message: "unsupported response_format" } } }, chat([{ content: `\`\`\`json\n${good}\n\`\`\`` }])); const r = await P.run(call({ schema }), hooks().h); assert.deepEqual(r.json, JSON.parse(good)); assert.equal(got[1].body.response_format, undefined); assert.match(got[1].body.messages[0].content, /JSON Schema/);
  start(chat([{ content: "{\"ideas\":\"없음\"}" }])); assert.equal((await P.run(call({ schema }), hooks().h)).json, undefined); start(chat([{ content: "모르겠습니다" }])); assert.equal((await P.run(call({ schema }), hooks().h)).json, undefined);
});
test("AI SDK: 오류를 구분하고, 받은 오류 본문과 키를 남기지 않는다", async () => {
  for (const [status, n] of [[401, 1], [404, 1], [500, 2]] as const) { start(...Array.from({ length: n }, () => ({ status, json: { error: { message: "비밀 원고" } } }))); await assert.rejects(P.run(call({}), hooks().h), (e: any) => e.status === status && !String(e.message).includes("비밀"), String(status)); }
  await assert.rejects(sdk("compatible", { baseURL: "http://127.0.0.1:58443/v1", fetch: guarded(true) }).run(call({}), hooks().h), (e: any) => e.code === "network"); await assert.rejects(sdk("compatible", { baseURL: "https://10.0.0.1/v1", fetch: guarded(false) }).run(call({}), hooks().h), (e: any) => e.code === "blocked_url");
  start({ location: `${base}/secret` }, { location: `${base}/secret` }); await assert.rejects(P.run(call({}), hooks().h)); assert.ok(got.length && got.every((g) => g.url !== "/secret"), "다른 곳으로 넘기는 응답은 따르지 않는다");
});
test("AI SDK: OpenAI와 xAI에는 대화를 저장하지 말라고 보낸다", async () => {
  for (const v of ["openai", "xai"] as const) { start({ status: 401, json: { error: { message: "x" } } }); await assert.rejects(sdk(v, { baseURL: base, apiKey: "k" }).run(call({}), hooks().h)); assert.deepEqual([got[0].url, got[0].body.store], ["/responses", false], v); }
});
test("모델 목록: 제공사마다 다른 모양을 읽고, 글과 이미지를 만들지 않는 모델은 뺀다", async () => {
  const ids = (p: Parameters<typeof read>[0], r: object[]) => read(p, r).map((m) => [m.id, m.kind]);
  assert.deepEqual(ids("openai", [{ id: "gpt-6.2-sol" }, { id: "text-embedding-3-large" }, { id: "gpt-image-2.6-sunburst" }, { id: "whisper-1" }, { id: "gpt-6-realtime" }, { id: "gpt-6.2-sol" }]), [["gpt-6.2-sol", "text"], ["gpt-image-2.6-sunburst", "image"]]);
  assert.deepEqual(read("google", [{ name: "models/gemini-4-hydrogen", displayName: "Gemini 4 Hydrogen", supportedGenerationMethods: ["generateContent"], outputTokenLimit: 65536 }, { name: "models/gemini-embedding-2", supportedGenerationMethods: ["embedContent"] }]), [{ id: "gemini-4-hydrogen", name: "Gemini 4 Hydrogen", kind: "text", max: 65536 }]);
  assert.deepEqual(read("openrouter", [{ id: "a/b", name: "A: B", architecture: { output_modalities: ["text"] }, pricing: { prompt: "0.0000005", completion: "0.0000025" }, top_provider: { max_completion_tokens: 8192 } }, { id: "a/b:batch", architecture: { output_modalities: ["text"] } }, { id: "openrouter/auto", name: "Auto", architecture: { output_modalities: ["text", "image"] }, pricing: { prompt: "-1", completion: "-1" } }]), [{ id: "a/b", name: "A: B", kind: "text", in: 0.5, out: 2.5, max: 8192 }, { id: "openrouter/auto", name: "Auto", kind: "text" }]);
  assert.deepEqual(ids("mistral", [{ id: "mistral-large-latest", capabilities: { completion_chat: true } }, { id: "mistral-x", capabilities: { completion_chat: false } }]), [["mistral-large-latest", "text"]]);
  start({ json: { data: [{ id: "claude-opus-5-6", display_name: "Claude Opus 5.6" }] } }); assert.equal((await list("anthropic", { apiKey: "k", baseURL: base }))[0].name, "Claude Opus 5.6"); assert.deepEqual([got[0].url, got[0].headers["x-api-key"], got[0].headers.authorization], ["/models?limit=1000", "k", undefined]);
  start({ json: { data: {} } }, { json: { data: [] } }); assert.deepEqual(await list("openrouter", { apiKey: "k", baseURL: base }), []); assert.deepEqual(got.map((g) => g.url), ["/key", "/models"]); start({ status: 401, json: {} }); await assert.rejects(list("groq", { apiKey: "k", baseURL: base }), (e: any) => e.status === 401); start({ json: { hello: 1 } }); await assert.rejects(list("groq", { apiKey: "k", baseURL: base }), (e: any) => e.code === "no_list");
});
