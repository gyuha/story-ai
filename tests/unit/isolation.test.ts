import test from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import { call, db, para, person, work } from "../helpers.ts";
import { route, routes } from "../../src/server/http.ts";

test("F-WORK-1 남의 작품에 속한 모든 경로가 404이고 아무것도 바뀌지 않는다", async () => {
  const a = await person("owner1", { limit: 50_000_000 }), b = await person("other1"), w = await a.post("/works", { title: "주인의 작품" }), W = `/works/${w.id}`, mine = await b.post("/works", { title: "남의 작품" });
  await a.put(`${W}/episodes/${w.episodeId}`, { version: 1, doc: para("린은 펜을 쥐었다.") }); const entry = (await a.post(`${W}/bible`, { kind: "character", name: "린", appearance: "흉터" })).id, rev = (await a.post(`${W}/episodes/${w.episodeId}/revisions`)).id, seed = (await a.post(`${W}/foreshadows`, { title: "종" })).id, note = (await a.post(`${W}/notes`, { title: "메모" })).id, chat = (await a.post(`${W}/chats`)).id, style = (await a.post(`${W}/styles`, { name: "먹", guide: "먹", model: "gemini-nano-banana-3" })).id;
  const img = (await a.raw("POST", `${W}/images/upload`, await sharp({ create: { width: 9, height: 9, channels: 3, background: "red" } }).png().toBuffer())).data.id, { runId } = await a.post(`${W}/ai`, { task: "summarize", episodeId: w.episodeId }), chk = await a.post(`${W}/ai`, { task: "check", episodeId: w.episodeId }); await work(); const prop = (await a.get(`${W}/runs/${runId}`)).proposals[0].id, find = (await a.get(`${W}/episodes/${w.episodeId}/findings`))[0].id; assert.ok(chk.runId);
  const ids: [RegExp, string][] = [[/\/volumes\//, w.volumeId], [/\/episodes\//, w.episodeId], [/\/bible\//, entry], [/\/foreshadows\//, seed], [/\/notes\//, note], [/\/chats\//, chat], [/\/styles\//, style], [/\/images\/|\/files\//, img], [/\/proposals\//, prop], [/\/findings\//, find]];
  const fill = (p: string, workId: string) => p.replace(":work", workId).replace(":run", runId).replace(":rev", rev).replace(":id", () => { const x = ids.find(([r]) => r.test(p)); assert.ok(x, `시험에 없는 경로: ${p}`); return x[1]; });
  const state = () => JSON.stringify(["works", "episodes", "volumes", "bible_entries", "foreshadows", "notes", "chats", "image_styles", "assets", "asset_links", "proposals", "consistency_findings", "ai_runs", "episode_revisions"].map((t) => db().prepare(`SELECT * FROM ${t} WHERE rowid IN (SELECT rowid FROM ${t})`).all())), before = state();
  const scoped = routes.filter((r) => r.path.includes(":work")); assert.ok(scoped.length > 60); let n = 0;
  for (const r of scoped) {
    const body = r.method === "GET" || r.method === "DELETE" ? undefined : {}, u = await call(r.method, fill(r.path, w.id), body); assert.equal(u.status, 401, `로그인 없이 ${r.method} ${r.path}`);
    const x = await b.raw(r.method, fill(r.path, w.id), body); assert.equal(x.status, 404, `${r.method} ${r.path} → ${x.status}`); n++;
    // 자기 작품 주소에 남의 자료 ID를 끼워 넣어도 통하지 않는다. 본문 검사에서 먼저 걸리는 것은 400이다.
    if (/:(id|run|rev)/.test(r.path)) { const y = await b.raw(r.method, fill(r.path, mine.id), body); assert.ok([400, 404].includes(y.status), `끼워 넣기 ${r.method} ${r.path} → ${y.status}`); }
  }
  assert.equal(n, scoped.length); assert.equal(state(), before);
  for (const r of routes.filter((r) => r.access === "owner")) assert.equal((await b.raw(r.method, r.path.replace(/:\w+/g, b.id), r.method === "GET" ? undefined : {})).status, 404, r.path);
  for (const r of routes.filter((r) => r.access === "user" && !r.path.includes(":work"))) assert.equal((await call(r.method, r.path.replace(/:\w+/g, "x"), r.method === "GET" || r.method === "DELETE" ? undefined : {})).status, 401, r.path);
});
test("같은 경로를 다시 등록하면 새 코드가 답한다", () => {
  const n = routes.length; route("GET", "/again", {}, () => "옛"); route("GET", "/again", {}, () => "새"); assert.equal(routes.length, n + 1); assert.equal(routes.pop()!.run({} as never), "새");
});
