import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { createHash } from "node:crypto";
import type { AddressInfo } from "node:net";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { db, person } from "../helpers.ts";
import { begin, REDIRECT, resume } from "../../src/server/ai/chatgpt.ts";
import type { Conn } from "../../src/server/ai/connections.ts";
import { chatgpt } from "../../src/server/ai/providers/chatgpt.ts";
import { CHAT_TOOLS, TASKS } from "../../src/server/ai/prompts.ts";
import { makeSealKey } from "../../src/server/ai/seal.ts";
import type { Call, Hooks, Usage } from "../../src/server/ai/types.ts";
import { leave, live, token } from "../../src/worker/chatgpt.ts";
import { check, list } from "../../src/worker/check.ts";
import { announce } from "../../src/worker/run.ts";

process.env.AI_KEY_SECRET = makeSealKey(); announce();
const a = await person("writer"), b = await person("other");
const row = (id: string) => db().prepare("SELECT * FROM ai_connections WHERE id=?").get(id) as Conn, conn = async (id: string) => (await a.get("/ai")).connections.find((c: any) => c.id === id);

// ── OpenAI 대신 답하는 로컬 서버. 외부로는 나가지 않는다. ──
type Answer = { status?: number; json?: object; sse?: object[] }; let queue: Answer[] = []; const got: { url: string; body: any; auth?: string }[] = [];
const keys = await generateKeyPair("RS256"), other = await generateKeyPair("RS256"), jwk = { ...(await exportJWK(keys.publicKey)), kid: "k1", alg: "RS256" };
const srv = http.createServer((q, s) => { const d: Buffer[] = []; q.on("data", (x) => d.push(x)); q.on("end", () => {
  if (q.url === "/.well-known/jwks.json") { s.writeHead(200, { "content-type": "application/json" }); return s.end(JSON.stringify({ keys: [jwk] })); }
  const t = Buffer.concat(d).toString(); got.push({ url: q.url!, auth: q.headers.authorization, body: q.headers["content-type"]?.startsWith("application/json") ? JSON.parse(t) : Object.fromEntries(new URLSearchParams(t)) }); const x = queue.shift() ?? { status: 500, json: {} };
  if (x.sse) { s.writeHead(200, { "content-type": "text/event-stream" }); for (const e of x.sse) s.write(`data: ${JSON.stringify(e)}\n\n`); return s.end(); } s.writeHead(x.status ?? 200, { "content-type": "application/json" }); s.end(JSON.stringify(x.json ?? {})); }); });
await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r)); test.after(() => { srv.closeAllConnections(); srv.close(); });
const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`, via = live(base), start = (...x: Answer[]) => { queue = x; got.length = 0; };
const SCOPE = "openid email offline_access resource.invoke chatgpt.tokens.use.direct";
const idToken = (nonce: string, o: { sub?: string; aud?: string; key?: CryptoKey } = {}) => new SignJWT({ nonce, email: "writer@example.com" }).setProtectedHeader({ alg: "RS256", kid: "k1" }).setIssuer("https://auth.openai.com").setAudience(o.aud ?? "oaiapp_1").setSubject(o.sub ?? "user-1").setExpirationTime("1h").sign(o.key ?? keys.privateKey);
const tokens = (id_token: string | undefined, n: string, o: object = {}): Answer => ({ json: { access_token: `접근-${n}`, refresh_token: `갱신-${n}`, id_token, expires_in: 3600, scope: SCOPE, ...o } });
/** 로그인을 시작하고 코드를 받아 온 것처럼 마무리한다. */
async function signIn(id?: string) {
  const state = new URL((await a.post("/ai/chatgpt", id ? { id } : {})).url).searchParams.get("state")!, r = await a.post("/ai/chatgpt/finish", { state, code: "c1", clientId: "oaiapp_1" }); return { id: r.id as string, first: r.first as boolean, nonce: resume(a.id, state)!.nonce, verifier: resume(a.id, state)!.verifier };
}

test("ChatGPT 로그인 주소는 문서의 규칙을 지키고, 시작한 사람만 마무리할 수 있다", async () => {
  const q = Object.fromEntries(new URL(begin(a.id)).searchParams), s = resume(a.id, q.state)!; assert.match(REDIRECT, /^http:\/\/127\.0\.0\.1:\d+\/ai\/connected$/);
  assert.deepEqual([q.client_id, q.redirect_uri, q.resource, q.response_type, q.code_challenge_method, q.nonce], ["dynamic_agent_client", REDIRECT, "https://api.openai.com/v1", "code", "S256", s.nonce]); assert.equal(q.code_challenge, createHash("sha256").update(s.verifier).digest("base64url")); assert.ok(s.verifier.length >= 43); assert.match(q.ext_agent_host_id, /^urn:uuid:/); assert.ok(q.scope.includes("chatgpt.tokens.use.direct"));
  const again = new URL(begin(a.id, { id: "x", account: { clientId: "oaiapp_9", email: "a@b.c" } })).searchParams; assert.deepEqual([again.get("client_id"), again.get("login_hint"), again.get("agent_name_hint"), again.get("ext_agent_host_id")], ["oaiapp_9", "a@b.c", null, q.ext_agent_host_id]);
  assert.equal(resume(b.id, q.state), undefined, "남이 시작한 로그인"); assert.equal(resume(a.id, q.state.replace(/^./, (c) => (c === "A" ? "B" : "A"))), undefined, "고친 값"); assert.equal(resume(a.id, ""), undefined);
  await b.post("/ai/chatgpt/finish", { state: q.state, code: "c", clientId: "oaiapp_1" }, 400); await a.post("/ai/chatgpt/finish", { state: q.state, code: "c", clientId: "dynamic_agent_client" }, 400); assert.match((await a.post("/ai/chatgpt/finish", { state: q.state, error: "access_denied" }, 400)).message, /허용하지 않아/);
});
test("ChatGPT 코드를 토큰으로 바꾸고, 만료 전에 한 번만 갱신한다", async () => {
  const s = await signIn(); assert.equal(s.first, true); assert.ok(!JSON.stringify(row(s.id)).includes("c1\"")); start(tokens(await idToken(s.nonce), "1")); const c = row(s.id); assert.equal((await token(c, via)).access, "접근-1");
  assert.deepEqual({ ...got[0] }, { url: "/api/accounts/oauth/token", auth: undefined, body: { grant_type: "authorization_code", client_id: "oaiapp_1", code: "c1", code_verifier: s.verifier, redirect_uri: REDIRECT, resource: "https://api.openai.com/v1" } });
  assert.equal((await conn(s.id)).email, "writer@example.com"); for (const t of ["접근-1", "갱신-1"]) { assert.ok(!JSON.stringify(row(s.id)).includes(t)); assert.ok(!JSON.stringify(await a.get("/ai")).includes(t)); }
  start(); assert.equal((await token(row(s.id), via)).access, "접근-1"); assert.equal(got.length, 0, "아직 쓸 수 있으면 다시 묻지 않는다");
  await signIn(s.id).then(async (x) => { start(tokens(await idToken(x.nonce), "2", { expires_in: 60 })); await token(row(s.id), via); }); start(tokens(undefined, "3"), tokens(undefined, "4")); const [x, y] = await Promise.all([token(row(s.id), via), token(row(s.id), via)]); assert.deepEqual([x.access, y.access, got.length, (got[0].body as any).refresh_token], ["접근-3", "접근-3", 1, "갱신-2"]);
  start({}); await leave(row(s.id), via); assert.deepEqual([got[0].url, (got[0].body as any).token, (got[0].body as any).client_id], ["/api/accounts/oauth/revoke", "갱신-3", "oaiapp_1"]); assert.equal(row(s.id), undefined);
});
test("ChatGPT 로그인 결과가 이상하면 쓰지 않는다", async () => {
  const fails = async (make: (nonce: string) => Promise<Answer>, code: string, id?: string) => { const s = await signIn(id); start(await make(s.nonce)); await assert.rejects(token(row(s.id), via), (e: any) => e.code === code, code); if (!id) await leave(row(s.id), via); };
  await fails(async () => tokens(await idToken("다른 값"), "x"), "plan_login"); await fails(async (n) => tokens(await idToken(n, { aud: "oaiapp_2" }), "x"), "plan_login"); await fails(async (n) => tokens(await idToken(n, { key: other.privateKey }), "x"), "plan_login"); await fails(async () => tokens(undefined, "x"), "plan_login");
  await fails(async (n) => tokens(await idToken(n), "x", { scope: "openid email" }), "plan_denied"); await fails(async () => ({ status: 400, json: { error: "invalid_grant" } }), "plan_login");
  const s = await signIn(); start(tokens(await idToken(s.nonce), "1", { expires_in: 60 })); await token(row(s.id), via); const sealed = row(s.id).key_sealed; start({ status: 503 }); await assert.rejects(token(row(s.id), via), (e: any) => e.status === 503); assert.equal(row(s.id).key_sealed, sealed, "잠깐의 장애로 로그인을 지우지 않는다");
  await fails(async (n) => tokens(await idToken(n, { sub: "user-2" }), "x"), "plan_other", s.id); await leave(row(s.id), via);
});
test("F-AI-10 ChatGPT로 연결하면 모델이 켜지고, 끊으면 바로 사라진다", async () => {
  const s = await signIn(); await check(); const c = await conn(s.id); assert.deepEqual([c.status, c.name, c.models.every((m: any) => m.on)], ["ok", "내 ChatGPT", true]); const m = (await a.get("/ai")).models.find((x: any) => x.id.startsWith(s.id)); assert.ok(m.groups.includes("research") && m.groups.includes("chat") && !m.groups.includes("image")); assert.ok(!(await a.get("/ai")).vendors.some((v: any) => v.id === "chatgpt"));
  await a.put(`/ai/connections/${s.id}/key`, { key: "sk-123456789012" }, 404); assert.equal((await b.raw("POST", "/ai/chatgpt", { id: s.id })).status, 404);
  await a.del(`/ai/connections/${s.id}`); assert.equal(await conn(s.id), undefined); assert.ok(!(await a.get("/ai")).models.some((x: any) => x.id.startsWith(s.id))); assert.ok(row(s.id), "작업자가 로그아웃할 때까지는 남는다"); await check(); assert.equal(row(s.id), undefined);
});

const hooks = () => { const u: Usage[] = [], t: string[] = []; return { u, t, h: { signal: new AbortController().signal, onText: (x) => t.push(x), allow: () => true, usage: (x) => u.push(x) } satisfies Hooks }; };
const call = (x: Partial<Call>): Call => ({ task: "chat", model: "gpt-6.2-sol", effort: "low", system: "규칙", history: [], parts: [{ text: "요청" }], maxOutput: 900, maxSteps: 4, ...x });
const plain = chatgpt({ apiKey: "tok", baseURL: base });
const end = (output: object[], o: object = {}): object => ({ type: "response.completed", response: { status: "completed", output, usage: { input_tokens: 100, output_tokens: 20, input_tokens_details: { cached_tokens: 30 } }, ...o } }), says = (text: string) => ({ type: "message", role: "assistant", content: [{ type: "output_text", text, annotations: [] }] });
test("ChatGPT: 받지 않는 항목을 빼고, 도구를 묶어 보낸다", async () => {
  const use = { type: "function_call", call_id: "t1", name: "search_work", namespace: "work", arguments: "{\"query\":\"린\"}" }; start({ sse: [end([use])] }, { sse: [{ type: "response.output_text.delta", delta: "찾음" }, end([says("찾음")])] }); const x = hooks(), calls: unknown[] = [];
  const r = await plain.run(call({ tools: CHAT_TOOLS, exec: (n, i) => { calls.push([n, i]); return "결과"; } }), x.h); assert.deepEqual([r.stop, r.text, calls], ["end", "찾음", [["search_work", { query: "린" }]]]);
  const q = got[0].body; assert.deepEqual([got[0].url, got[0].auth, q.store, q.stream, q.instructions], ["/responses", "Bearer tok", false, true, "규칙"]); for (const k of ["max_output_tokens", "max_tool_calls", "metadata", "temperature", "user", "truncation", "previous_response_id"]) assert.ok(!(k in q), k);
  assert.deepEqual([q.tools.length, q.tools[0].type, q.tools[0].tools.length], [1, "namespace", CHAT_TOOLS.length]); assert.deepEqual(got[1].body.input.slice(1), [use, { type: "function_call_output", call_id: "t1", output: "결과" }]); assert.deepEqual(x.u[0], { input: 70, cacheRead: 30, cacheWrite: 0, output: 20, searches: 0 });
  start({ sse: [end([says("{}")])] }); await plain.run(call({ web: 3, schema: TASKS.ideas.schema }), hooks().h); assert.deepEqual([got[0].body.tools, got[0].body.text.format.type, "max_tool_calls" in got[0].body], [[{ type: "web_search" }], "json_schema", false]);
});
test("ChatGPT: 한도, 자격, 로그인 오류를 구분한다", async () => {
  const limit = { code: "subscription_sharing_usage_limit_exceeded", message: "x" }; start({ status: 429, json: { error: limit } }, { status: 429, json: { error: limit } }); await assert.rejects(plain.run(call({}), hooks().h), (e: any) => e.code === "plan_limit" && e.status === 429);
  start({ sse: [{ type: "response.failed", response: { status: "failed", output: [], error: limit } }] }); await assert.rejects(plain.run(call({}), hooks().h), (e: any) => e.code === "plan_limit");
  for (const [status, json, code] of [[403, { error: { code: "subscription_sharing_user_not_eligible" } }, "plan_denied"], [403, { detail: "region" }, "plan_denied"], [401, { detail: "x" }, "plan_login"], [400, { error: { code: "subscription_sharing_unsupported_capability" } }, "provider_rejected"]] as const) { start({ status, json }); await assert.rejects(plain.run(call({}), hooks().h), (e: any) => e.code === code, code); }
  start({ json: { models: [{ slug: "gpt-6.2-sol", display_name: "GPT-6.2 Sol", visibility: "list" }, { slug: "숨김", visibility: "hide" }] } }); assert.deepEqual(await list("chatgpt", { apiKey: "tok", baseURL: base }), [{ id: "gpt-6.2-sol", name: "GPT-6.2 Sol", kind: "text" }]); assert.deepEqual([got[0].url, got[0].auth], ["/models", "Bearer tok"]);
});
