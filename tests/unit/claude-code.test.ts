import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { db, DIR, person, work } from "../helpers.ts";
import { claudeCode, whoami } from "../../src/server/ai/providers/claude-code.ts";
import { TASKS } from "../../src/server/ai/prompts.ts";
import type { Call, Hooks, Usage } from "../../src/server/ai/types.ts";
import { check } from "../../src/worker/check.ts";

// ── 설치된 claude 대신 받은 것을 적고 정해 둔 줄을 내보내는 프로그램 ──
const bin = path.join(DIR, "bin"), GOT = path.join(bin, "got.json"), SAY = path.join(bin, "say.json"), PATH = process.env.PATH; fs.mkdirSync(bin, { recursive: true });
fs.writeFileSync(path.join(bin, "claude"), `#!${process.execPath}
const fs = require("fs"), say = JSON.parse(fs.readFileSync(${JSON.stringify(SAY)}, "utf8")); let input = "";
process.stdin.on("data", (d) => { input += d; }).on("end", () => { fs.writeFileSync(${JSON.stringify(GOT)}, JSON.stringify({ args: process.argv.slice(2), env: process.env, cwd: process.cwd(), files: fs.readdirSync("."), input }));
  process.stdout.write(say.lines.map((l) => typeof l === "string" ? l : JSON.stringify(l)).join("\\n")); process.exitCode = say.exit ?? 0; if (say.hang) setInterval(() => {}, 1000); });`, { mode: 0o755 });
process.env.PATH = `${bin}:${PATH}`; process.env.ANTHROPIC_API_KEY = "sk-ant-넘기면-안-됨";
const say = (lines: unknown[], o: object = {}) => { fs.rmSync(GOT, { force: true }); fs.writeFileSync(SAY, JSON.stringify({ lines, ...o })); }, got = () => JSON.parse(fs.readFileSync(GOT, "utf8"));
const hooks = (signal = new AbortController().signal) => { const u: Usage[] = [], t: string[] = []; return { u, t, h: { signal, onText: (x) => t.push(x), allow: () => true, usage: (x) => u.push(x) } satisfies Hooks }; };
const call = (x: Partial<Call> = {}): Call => ({ task: "draft", model: "claude-opus-5-6", effort: "low", system: "규칙", history: [], parts: [{ text: "요청" }], maxOutput: 900, maxSteps: 1, ...x });
const delta = (text: string) => ({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text } } }), says = (text: string, error?: string) => ({ type: "assistant", message: { content: [{ type: "thinking", thinking: "속" }, { type: "text", text }] }, ...(error ? { error } : {}) });
const end = (o: object = {}) => ({ type: "result", subtype: "success", is_error: false, usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 3, cache_creation_input_tokens: 2 }, ...o });

test("Claude Code: 도구와 설정을 끄고, 앱의 비밀 값을 빼고, 빈 폴더에서 실행한다", async () => {
  say(["설명 줄", delta("비가 "), delta("온다."), says("비가 온다."), end()]); const x = hooks(), r = await claudeCode.run(call({ parts: [{ text: "그림" }, { data: "aGk=", mime: "image/png" }] }), x.h);
  assert.deepEqual([r.stop, r.text, x.t, x.u], ["end", "비가 온다.", ["비가 ", "온다."], [{ input: 10, cacheRead: 3, cacheWrite: 2, output: 5, searches: 0 }]]); const g = got(), after = (k: string) => g.args[g.args.indexOf(k) + 1];
  assert.deepEqual([after("--model"), after("--effort"), after("--system-prompt"), after("--tools"), after("--setting-sources"), g.args.includes("--safe-mode"), g.args.includes("--no-session-persistence"), g.args.includes("--json-schema")], ["claude-opus-5-6", "low", "규칙", "", "", true, true, false]);
  assert.deepEqual(JSON.parse(g.input).message.content, [{ type: "text", text: "그림" }, { type: "image", source: { type: "base64", media_type: "image/png", data: "aGk=" } }]);
  for (const k of ["ANTHROPIC_API_KEY", "AUTH_SECRET", "SECRETS_DIR", "DATA_DIR"]) assert.ok(!(k in g.env), k); assert.equal(g.env.CLAUDE_CODE_MAX_OUTPUT_TOKENS, "900"); assert.deepEqual(g.files, []); assert.equal(fs.existsSync(g.cwd), false, "임시 폴더를 지운다");
  say([says("정리했습니다"), end({ structured_output: { ideas: [] } })]); assert.deepEqual((await claudeCode.run(call({ schema: TASKS.ideas.schema }), hooks().h)).json, { ideas: [] }); assert.ok(got().args.includes("--json-schema"));
});
test("Claude Code: 오류 글은 원고에 넣지 않고 이유를 구분한다", async () => {
  for (const [error, code] of [["authentication_failed", "cli_login"], ["rate_limit", "cli_limit"], ["billing_error", "cli_limit"], ["server_error", "overloaded"], ["처음 보는 값", "provider"]]) { say([says("Not logged in", error), end({ is_error: true })], { exit: 1 }); await assert.rejects(claudeCode.run(call(), hooks().h), (e: any) => e.code === code, code); }
  say([says("앞부분"), says("API Error", "max_output_tokens"), end({ is_error: true })], { exit: 1 }); const r = await claudeCode.run(call(), hooks().h); assert.deepEqual([r.stop, r.text], ["length", "앞부분"]);
  say([{ type: "stream_event", event: { type: "message_delta", delta: { stop_reason: "refusal" } } }, end()]); assert.equal((await claudeCode.run(call(), hooks().h)).stop, "refusal");
  say([delta("끊긴 ")], { exit: 1 }); await assert.rejects(claudeCode.run(call(), hooks().h), (e: any) => e.code === "network");
});
test("Claude Code: 취소하면 프로그램을 끝낸다", async () => {
  say([delta("쓰는 중"), ""], { hang: true }); const c = new AbortController(), x = hooks(c.signal), p = claudeCode.run(call(), { ...x.h, onText: () => c.abort(new Error("cancelled")) }); await assert.rejects(p, /cancelled/); assert.equal(fs.existsSync(got().cwd), false);
});
test("Claude Code: 설치와 로그인을 확인한다", async () => {
  say([JSON.stringify({ loggedIn: true, email: "me@example.com", subscriptionType: "max" }, null, 2)]); assert.deepEqual(await whoami(), { email: "me@example.com", plan: "max" }); assert.deepEqual(got().args, ["auth", "status"]);
  say([{ loggedIn: false }], { exit: 1 }); await assert.rejects(whoami(), (e: any) => e.code === "cli_login");
});
test("F-AI-10 서버의 Claude Code는 소유자만 연결하고 쓴다", async () => {
  const o = await person("boss", { owner: true }), a = await person("writer"); await a.post("/ai/claude-code", {}, 404); const { id } = await o.post("/ai/claude-code"); await o.post("/ai/claude-code", {}, 400); await check();
  const d = await o.get("/ai"), c = d.connections[0]; assert.deepEqual([c.status, c.email, c.plan, c.models.map((m: any) => m.on)], ["ok", "writer@example.com", "max", [true, true, true]]); assert.ok(!d.vendors.some((v: any) => v.id === "claude-code"));
  const m = d.models.find((x: any) => x.id === `${id}/claude-opus-5-6`); assert.ok(m.groups.includes("write")); for (const g of ["chat", "research", "image"]) assert.ok(!m.groups.includes(g), g); await o.put(`/ai/connections/${id}/key`, { key: "sk-123456789012" }, 404);
  const w = await o.post("/works", { title: "소유자의 작품" }), send = async () => { const { runId } = await o.post(`/works/${w.id}/ai`, { task: "ideas", kind: "이름", model: m.id }); return async () => { await work(); return o.get(`/works/${w.id}/runs/${runId}`); }; };
  const r = await (await send())(); assert.deepEqual([r.status, r.cost], ["succeeded", null]); await o.post(`/works/${w.id}/ai`, { task: "research", question: "통금", model: m.id }, 400);
  // 기록이 어떻게 바뀌어도 작업자가 한 번 더 막는다.
  const later = await send(); db().prepare("UPDATE users SET role='member' WHERE id=?").run(o.id); const blocked = await later(); assert.deepEqual([blocked.status, blocked.error], ["failed", "no_key"]); db().prepare("UPDATE users SET role='owner' WHERE id=?").run(o.id);
  await o.del(`/ai/connections/${id}`); assert.equal((await o.get("/ai")).connections.length, 0);
});
