import test, { after } from "node:test";
import assert from "node:assert/strict";
import * as L from "../e2e/lib.ts";
after(L.close);
const p95 = (x: number[]) => x.toSorted((a, b) => a - b)[Math.ceil(x.length * 0.95) - 1];
// 2만 자가 넘는 회차. 설정 이름 30개가 본문에 표시되고 자동 저장도 함께 돈다.
const names = Array.from({ length: 30 }, (_, i) => `인물${String.fromCharCode(44032 + i * 28)}`), lines = Array.from({ length: 210 }, (_, i) => `${names[i % 30]}은 서고의 문을 밀고 들어가 ${i}번째 책장을 살폈다. `.padEnd(100, "촛불이 흔들리고 발소리가 가까워졌다. "));

test("2만 자 회차에서 글자를 넣고 화면에 그릴 때까지 p95 50ms 이내", async (t) => {
  const a = await L.person("kim"), p = a.p, w = await a.post("/works", { title: "긴 회차" }), n = lines.join("").length; assert.ok(n >= 20_000);
  for (const name of names) await a.post(`/works/${w.id}/bible`, { kind: "character", name, description: "시험 인물" });
  await a.put(`/works/${w.id}/episodes/${w.episodeId}`, { version: 1, doc: L.para(...lines) });
  await p.goto(`${L.ORIGIN}/w/${w.id}/write/${w.episodeId}`); await p.locator(".prose p").nth(209).waitFor(); await p.waitForTimeout(500);
  // 키가 눌린 시각부터 다음 화면이 그려진 직후까지 잰다.
  await p.evaluate(() => { const got: number[] = []; Object.assign(window, { got }); document.addEventListener("keydown", (e) => { const at = e.timeStamp; requestAnimationFrame(() => { const c = new MessageChannel(); c.port1.onmessage = () => got.push(performance.now() - at); c.port2.postMessage(0); }); }, true); });
  for (const at of [105, 209]) { await p.locator(".prose p").nth(at).click(); await p.keyboard.type("abcdefghij klmnopqrs tuvwxyz ".repeat(6), { delay: 40 }); }
  await p.locator('[data-state="saved"]').waitFor(); const got = await p.evaluate(() => (window as unknown as { got: number[] }).got), v = p95(got);
  t.diagnostic(`${n}자, ${got.length}회 입력, p95 ${v.toFixed(1)}ms, 최대 ${Math.max(...got).toFixed(1)}ms`); assert.ok(got.length >= 300); assert.ok(v <= 50, `p95 ${v}ms`);
  assert.equal(L.bodyOf(w.episodeId).split("abcdefghij").length - 1, 12);
});

test("AI 글쓰기와 이미지를 만드는 동안 2만 자 회차 저장 p95 300ms 이내", async (t) => {
  const a = await L.person("lee"), w = await a.post("/works", { title: "저장" }), W = `/works/${w.id}`, other = (await a.post(`${W}/episodes`, { volumeId: w.volumeId, title: "다른 회차" })).id;
  await a.put(`${W}/episodes/${other}`, { version: 1, doc: L.para(...lines, "[느리게]") });
  const active = L.db().prepare("SELECT count(*) FROM ai_runs WHERE status='running'").pluck(), open = L.db().prepare("SELECT count(*) FROM ai_runs WHERE status IN ('queued','running')").pluck(); let on = true, made = 0, version = 1, busy = 0; const got: number[] = [];
  // 실제 AI처럼 길게 흘려보내는 작업 2개를 먼저 띄우고, 남은 자리(최대 4개)를 이미지 작업으로 계속 채운다.
  for (; made < 2; made++) await a.post(`${W}/ai`, { task: "check", episodeId: other });
  const feed = (async () => { while (on) { if ((open.get() as number) < 4) { await a.post(`${W}/images`, { purpose: "illustration", scene: "서고의 촛불" }); made++; } else await new Promise((r) => setTimeout(r, 10)); } })(); feed.catch(() => {});
  try {
    await L.until(() => (active.get() as number) > 0);
    for (let i = 0; i < 200; i++) { const doc = L.para(...lines, `저장 ${i}`), t0 = performance.now(); version = (await a.put(`${W}/episodes/${w.episodeId}`, { version, doc })).version; got.push(performance.now() - t0); if ((active.get() as number) > 0) busy++; await new Promise((r) => setTimeout(r, 25)); }
  } finally { on = false; } await feed;
  const v = p95(got); t.diagnostic(`${got.length}회 저장, AI 작업 ${made}개, 작업 중이던 저장 ${busy}회, p95 ${v.toFixed(1)}ms, 최대 ${Math.max(...got).toFixed(1)}ms`);
  assert.ok(busy >= 100, `AI 작업과 겹친 저장이 ${busy}회뿐`); assert.ok(v <= 300, `p95 ${v}ms`); assert.match(L.bodyOf(w.episodeId), /저장 199$/);
});
