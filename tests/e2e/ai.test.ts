import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright";
import * as L from "./lib.ts";
let a: Awaited<ReturnType<typeof L.person>>, p: Page;
before(async () => { a = await L.person("kim"); p = a.p; }); after(L.close);
const A = "린은 서고의 문을 밀었다.", B = "칼리안은 대답하지 않았다.";
const open = async (title: string, ...lines: string[]) => { const w = await a.post("/works", { title }); await a.put(`/works/${w.id}/episodes/${w.episodeId}`, { version: 1, doc: L.para(...lines) }); await p.goto(`${L.ORIGIN}/w/${w.id}/write/${w.episodeId}`); await p.locator(".prose").waitFor(); return w as { id: string; volumeId: string; episodeId: string }; };
const pick = (i: number) => p.locator(".prose p").nth(i).click({ clickCount: 3 }), accept = () => p.getByRole("button", { name: "수락", exact: true }).click(), end = async () => { await p.locator(".prose").click(); await p.keyboard.press("ControlOrMeta+End"); };
const cost = (id: string) => L.db().prepare("SELECT cost_micros FROM ai_runs WHERE id=?").pluck().get(id) as number, lastRun = () => L.db().prepare("SELECT id, status FROM ai_runs ORDER BY id DESC LIMIT 1").get() as { id: string; status: string };

test("F-AI-1 F-AI-2 F-AI-3 F-AI-13 초안, 이어쓰기, 다듬기는 수락해야만 원고에 들어가고 기록에 남는다", async () => {
  const w = await open("집필", A, B); await pick(0); await p.getByRole("button", { name: "다듬기", exact: true }).click(); await p.getByRole("button", { name: "수락", exact: true }).waitFor(); assert.equal(L.bodyOf(w.episodeId), `${A}\n${B}`);
  await p.getByRole("button", { name: "거절" }).click(); await p.getByText("바뀐 것은 없습니다").waitFor(); assert.equal(L.bodyOf(w.episodeId), `${A}\n${B}`);
  await pick(0); await p.getByRole("button", { name: "늘리기" }).click(); await accept(); await p.getByText("원고에 반영했습니다").waitFor(); assert.equal(L.bodyOf(w.episodeId), `${A.slice(0, -1)}, 그리고 숨을 골랐다.\n${B}`); assert.match(await p.locator(".prose").innerText(), /숨을 골랐다/);
  await end(); await p.getByRole("button", { name: "커서 뒤로 이어쓰기" }).click(); await p.getByRole("button", { name: "고쳐서 수락" }).click(); await p.getByLabel("고쳐서 수락할 글").fill("내가 고친 다음 문장."); await p.getByRole("button", { name: "고친 글로 수락" }).click(); await L.until(() => L.bodyOf(w.episodeId).endsWith("내가 고친 다음 문장."));
  await end(); await p.keyboard.type(" 직접 쓴 글."); await p.locator('[data-state="saved"]').waitFor(); assert.match(L.bodyOf(w.episodeId), /직접 쓴 글\.$/);
  await end(); await p.getByRole("button", { name: "장면 초안" }).click(); await accept(); await L.until(() => L.bodyOf(w.episodeId).includes("자정의 종이"));
  await p.getByRole("button", { name: "작품 설정" }).click(); await p.getByRole("region", { name: "AI 사용 기록 표" }).waitFor(); assert.deepEqual(await p.getByRole("region", { name: "AI 사용 기록 표" }).locator("tbody tr td:nth-child(5)").allInnerTexts(), ["수락", "고쳐서 수락", "수락"]);
});
test("F-AI-3 제안을 만든 뒤 원문을 고치면 자동으로 넣지 않고 자리를 고르게 한다", async () => {
  const w = await open("바뀐 자리", A, B); await pick(0); await p.getByRole("button", { name: "줄이기" }).click(); await p.getByRole("button", { name: "수락", exact: true }).waitFor(); await pick(0); await p.keyboard.type("완전히 새로 썼다."); await accept(); await p.getByText("그 자리의 글이 바뀌었습니다").waitFor(); assert.doesNotMatch(L.bodyOf(w.episodeId), /숨을 골랐다/);
  await pick(1); await p.getByRole("button", { name: "고른 자리에 넣기" }).click(); await L.until(() => /숨을 골랐다/.test(L.bodyOf(w.episodeId))); assert.match(L.bodyOf(w.episodeId), /^완전히 새로 썼다\.\n.*숨을 골랐다\.$/s);
});
test("F-AI-1 이어쓰기는 커서가 있는 문단 뒤에 들어가고, 들어갈 자리를 미리 보이며, 바로 되돌린다", async () => {
  const w = await open("들어갈 자리", A, B, "셋째 문단이다."), line = p.locator(".prose p").first(); await line.click({ position: { x: 40, y: 12 } });
  const bar = p.getByRole("region", { name: "이어서 쓰기" }); await bar.getByRole("button", { name: `‘${A}’ 뒤` }).waitFor(); await bar.getByRole("button", { name: /커서 뒤로 이어쓰기 최대 \$/ }).waitFor(); assert.equal(L.db().prepare("SELECT count(*) FROM ai_runs WHERE work_id=?").pluck().get(w.id), 0);
  await bar.getByRole("button", { name: "커서 뒤로 이어쓰기" }).click(); const card = p.getByRole("article", { name: /^제안\. 이어쓰기/ }); await card.getByText(`‘${A}’ 뒤에 들어갑니다.`).waitFor(); await p.locator(".prose p:first-child + .slot").waitFor();
  // 다른 곳을 고쳐 자리가 밀려도 그 자리에 들어간다.
  await p.locator(".prose p").last().click(); await p.keyboard.type(" 끝."); await accept(); await p.getByText("원고에 반영했습니다").waitFor(); const body = L.bodyOf(w.episodeId); assert.ok(body.startsWith(`${A}\n`) && body.endsWith(`\n${B}\n셋째 문단이다. 끝.`) && body.length > `${A}\n${B}\n셋째 문단이다. 끝.`.length + 5, body);
  await p.locator(".prose .new").first().waitFor(); assert.equal(await p.locator(".slot").count(), 0); assert.ok(await p.locator(".prose").evaluate((e) => e === document.activeElement));
  await p.getByRole("status").getByRole("button", { name: "되돌리기" }).click(); await L.until(() => L.bodyOf(w.episodeId) === `${A}\n${B}\n셋째 문단이다. 끝.`);
});
test("F-BIBLE-4 F-BIBLE-8 원고 화면에서 늦은 복선, 장면 계획, 앞 회차 줄거리를 본다", async () => {
  const w = await open("이번 회차", A), two = await a.post(`/works/${w.id}/episodes`, { volumeId: w.volumeId, title: "둘째" }); await a.ctx.request.patch(`${L.ORIGIN}/api/works/${w.id}/episodes/${w.episodeId}`, { data: { summary: "린이 서고에 들어간다.", status: "done" }, headers: { origin: L.ORIGIN } }); await a.ctx.request.patch(`${L.ORIGIN}/api/works/${w.id}/episodes/${two.id}`, { data: { outline: ["린이 종을 센다"] }, headers: { origin: L.ORIGIN } }); await a.post(`/works/${w.id}/foreshadows`, { title: "젖은 장갑", detail: "", status: "planted", planted: w.episodeId, due: w.episodeId });
  await p.goto(`${L.ORIGIN}/w/${w.id}/write/${two.id}`); await p.getByRole("button", { name: "이번 회차 늦은 복선 1" }).click(); const box = p.getByRole("region", { name: "이번 회차" }); for (const t of ["린이 종을 센다", /늦은 복선: 젖은 장갑/, "린이 서고에 들어간다.", `끝부분: “${A}”`]) await box.getByText(t).waitFor();
});
test("F-AI-1 휴대폰에서는 수락하면 AI 창이 닫히고 들어간 글이 보인다", async () => {
  const b = await L.person("phone", { width: 390, height: 800 }), q = b.p, w = await b.post("/works", { title: "휴대폰" }); await b.put(`/works/${w.id}/episodes/${w.episodeId}`, { version: 1, doc: L.para(...Array.from({ length: 40 }, () => B)) }); const pane = q.getByRole("complementary", { name: "AI와 참고" });
  await q.goto(`${L.ORIGIN}/w/${w.id}/write/${w.episodeId}`); await q.locator(".prose p").first().waitFor(); await q.getByRole("button", { name: "이어쓰기 열기" }).click(); await q.getByText(/로 보냅니다/).waitFor(); assert.ok(await q.locator(".cont").evaluate((e) => e.scrollWidth <= e.clientWidth), "이어쓰기 막대 가로 넘침"); await q.getByRole("button", { name: "커서 뒤로 이어쓰기" }).click(); await q.getByRole("button", { name: "자리 보기" }).click(); await pane.waitFor({ state: "detached" }); await q.locator(".slot").waitFor(); assert.ok(await q.locator(".slot").evaluate((e) => { const r = e.getBoundingClientRect(), b = document.querySelector(".keep .scroll")!.getBoundingClientRect(); return r.top >= b.top && r.bottom <= b.bottom; }));
  await q.getByRole("button", { name: "AI 열기" }).click(); await q.getByRole("button", { name: "수락", exact: true }).click(); await pane.waitFor({ state: "detached" }); await q.locator(".prose .new").first().waitFor(); await q.getByRole("button", { name: "되돌리기" }).waitFor(); assert.equal(await q.locator(".slot").count(), 0);
});
test("F-AI-12 만드는 중 새로고침해도 이어 보이고, 취소하면 받은 글이 남는다", async () => {
  await open("취소", A, B); await end(); await p.getByLabel("요청 사항").fill("[느리게] 이어서"); await p.getByRole("button", { name: "커서 뒤로 이어쓰기" }).click(); await p.locator(".live .sug").waitFor(); const got = (await p.locator(".live .sug").innerText()).length;
  await p.reload(); await p.waitForFunction((n) => (document.querySelector(".live .sug")?.textContent?.length ?? 0) > n, got); await p.locator(".live").getByRole("button", { name: "취소" }).click(); await L.until(() => lastRun().status === "cancelled"); assert.ok(cost(lastRun().id) > 0); await p.locator(".live").waitFor({ state: "detached" });
  await end(); await p.getByLabel("요청 사항").fill("[느리게] 다시"); await p.getByRole("button", { name: "커서 뒤로 이어쓰기" }).click(); await p.locator(".live .sug").waitFor(); await p.locator(".live").getByRole("button", { name: "취소" }).click(); await p.getByText("취소했습니다. 받은 글은 남아 있습니다").waitFor(); assert.ok((await p.locator(".live .sug").innerText()).length > 0);
});
test("F-AI-12 제공사 오류와 거절을 구분해 알린다", async () => {
  await open("오류", A); await end(); for (const [t, say] of [["[오류]", /바쁘거나 멈췄습니다/], ["[거절]", /안전 기준을 이유로/]] as const) { await p.getByLabel("요청 사항").fill(t); await p.getByRole("button", { name: "커서 뒤로 이어쓰기" }).click(); await p.getByText(say).waitFor(); await p.locator(".pane").getByRole("button", { name: "닫기" }).first().click(); }
});
test("F-AI-4 F-BIBLE-5 아이디어를 골라 장면 계획에 넣고, 계획을 고쳐 저장한다", async () => {
  const w = await open("아이디어", A); await p.getByRole("button", { name: "전개", exact: true }).click(); const box = p.getByRole("article", { name: "아이디어 후보" }); await box.waitFor(); assert.equal(await box.locator(".ideas li").count(), 3); await box.getByRole("button", { name: "장면 계획에 추가" }).nth(1).click(); await p.getByText("장면 계획에 더했습니다").waitFor();
  await p.getByRole("link", { name: "플롯과 복선" }).click(); await p.getByRole("tab", { name: "장면 계획" }).click(); const s = p.getByLabel("1화 장면 1"); await s.waitFor(); assert.match(await s.inputValue(), /서고가 불탄다/); await p.getByRole("button", { name: "장면 추가" }).click(); await p.getByLabel("1화 장면 2").fill("린이 도망친다"); await p.getByRole("button", { name: "장면 계획 저장" }).click(); await p.getByText("장면 계획을 저장했습니다").waitFor(); assert.equal((await a.get(`/works/${w.id}/episodes/${w.episodeId}`)).outline[1], "린이 도망친다");
  await p.getByRole("button", { name: "장면 추가" }).click(); await p.getByLabel("1화 장면 3").fill("저장 전"); await p.getByRole("tab", { name: "장면 계획" }).press("ArrowRight"); assert.ok(!(await s.isVisible())); await p.getByLabel("작품 줄거리").fill("이름을 지우는 이야기");
  await p.getByRole("tab", { name: "장면 계획" }).click(); assert.equal(await p.getByLabel("1화 장면 3").inputValue(), "저장 전", "탭을 옮겨도 쓰던 글이 남는다"); await p.getByRole("tab", { name: "줄거리" }).click(); await p.getByRole("button", { name: "저장", exact: true }).first().click(); await p.getByText("작품 줄거리를 저장했습니다").waitFor(); assert.equal((await a.get(`/works/${w.id}`)).synopsis, "이름을 지우는 이야기");
});
test("F-AI-5 F-AI-10 고른 문장을 붙여 대화하고, 제안은 수락해야 반영되며, 모델을 바꿔 이어 간다", async () => {
  const w = await open("대화", A, B); await pick(1); await p.getByRole("button", { name: "대화에 붙이기" }).click(); await p.getByText(/고른 문장: 칼리안은/).waitFor(); await p.getByLabel("AI에게 요청").fill("이 문장을 바꿔 줘"); await p.keyboard.press("Enter"); await p.getByText("에 대한 답입니다").waitFor(); assert.equal(L.bodyOf(w.episodeId), `${A}\n${B}`); await p.getByText(/^참고한 것/).last().click(); await p.getByText(/찾아 읽음/).first().waitFor();
  await accept(); await L.until(() => L.bodyOf(w.episodeId) === `${A}\n칼리안은 대답하지 않았다 다시.`); await p.getByLabel("대화에 쓸 모델").selectOption({ label: "Gemini 4 Hydrogen" }).catch(async () => { const v = await p.getByLabel("대화에 쓸 모델").locator("option").evaluateAll((o) => (o as HTMLOptionElement[]).map((x) => x.value)); await p.getByLabel("대화에 쓸 모델").selectOption(v.find((x) => x.startsWith("gemini"))!); });
  await p.getByLabel("AI에게 요청").fill("이어서 하나 더"); await p.getByRole("button", { name: "보내기" }).click(); await p.getByText("“이어서 하나 더”에 대한 답입니다").waitFor(); assert.match(L.db().prepare("SELECT model FROM ai_runs ORDER BY id DESC LIMIT 1").pluck().get() as string, /gemini/); await p.reload(); await p.getByText("“이어서 하나 더”에 대한 답입니다").waitFor();
});
test("F-AI-6 F-BIBLE-4 회차를 완료하면 후보를 고르고, 고른 것만 저장된다", async () => {
  const w = await open("회차 정리", A, B); await p.getByRole("button", { name: "회차 완료" }).click(); await p.getByText(/비용은 최대/).waitFor(); assert.equal((await a.get(`/works/${w.id}/runs`)).length, 0); await p.getByRole("button", { name: "AI로 정리하기" }).click(); await p.getByRole("heading", { name: "새로 나온 설정" }).waitFor(); await p.getByLabel("이 회차의 줄거리 내용").fill("린이 서고에 들어간다."); await p.getByRole("checkbox", { name: /열두 번의 종/ }).check(); await p.getByRole("button", { name: "선택한 항목 저장하고 완료" }).click(); await p.getByText("1화를 완료했습니다").waitFor();
  const e = await a.get(`/works/${w.id}/episodes/${w.episodeId}`); assert.deepEqual([e.status, e.summary], ["done", "린이 서고에 들어간다."]); assert.deepEqual((await a.get(`/works/${w.id}/bible`)).entries.map((x: { name: string }) => x.name), ["젖은 장갑"]); assert.deepEqual((await a.get(`/works/${w.id}/foreshadows`)).map((x: { title: string }) => x.title), ["열두 번의 종"]);
});
test("F-AI-6 원고 화면에서 비용을 보고 줄거리를 요약하고, 고쳐서 저장한다", async () => {
  const w = await open("줄거리", A, B), sum = () => L.db().prepare("SELECT summary FROM episodes WHERE id=?").pluck().get(w.episodeId); await p.getByRole("button", { name: "줄거리", exact: true }).click(); const box = p.getByRole("dialog", { name: "이 회차 줄거리" }); await box.getByText("아직 저장한 줄거리가 없습니다.").waitFor(); await box.getByRole("button", { name: /AI로 요약하기 최대 \$/ }).click();
  await p.getByRole("article", { name: /^제안\. 줄거리/ }).waitFor(); assert.equal(sum(), ""); await p.getByRole("button", { name: "고쳐서 수락" }).click(); await p.getByLabel("고쳐서 수락할 글").fill("린이 서고에 들어간다."); await p.getByRole("button", { name: "고친 글로 수락" }).click(); await L.until(() => sum() === "린이 서고에 들어간다.");
  await p.getByRole("button", { name: "줄거리", exact: true }).click(); await box.getByText("린이 서고에 들어간다.").waitFor(); await box.getByRole("button", { name: /AI로 다시 요약하기/ }).waitFor(); assert.equal(L.bodyOf(w.episodeId), `${A}\n${B}`);
});
test("F-AI-7 F-AI-8 F-BIBLE-6 충돌을 원고에서 짚어 주고 의도한 것은 닫으며, 독자 관점으로 검토한다", async () => {
  const w = await open("점검", A, B); await a.post(`/works/${w.id}/bible`, { kind: "character", name: "칼리안", description: "말이 많다" }); await p.reload(); await p.getByRole("button", { name: "일관성 점검" }).click(); await p.getByRole("button", { name: "1화 점검하기" }).click(); const c = p.getByRole("article", { name: "어긋난 곳" }); await c.waitFor(); assert.equal(await c.count(), 1); await p.locator(".prose .bad").first().waitFor(); assert.equal((await p.locator(".prose .bad").allInnerTexts()).join(""), await c.locator("dd").first().innerText());
  await c.getByRole("button", { name: "의도한 것" }).click(); await c.getByLabel("의도한 이유").fill("린의 착각"); await c.getByRole("button", { name: "다시 알리지 않기" }).click(); await p.getByText("남은 충돌이 없습니다").waitFor(); await p.getByText("점검한 범위").click(); await p.getByText("AI가 모든 충돌을 찾지는 못할 수 있습니다").waitFor();
  await p.getByRole("button", { name: "독자의 눈으로 보기" }).click(); await p.getByRole("region", { name: "검토 결과" }).getByText("하나만 고친다면").waitFor();
});
test("F-AI-9 내 원고에서 문체를 뽑아 고친 뒤 적용한다", async () => {
  const w = await open("문체", ...Array.from({ length: 20 }, () => `${A} ${B}`)); await p.getByRole("button", { name: "작품 설정" }).click(); await p.getByRole("button", { name: "내 원고에서 문체 뽑기" }).click(); await p.getByRole("button", { name: "문체 뽑기", exact: true }).click(); await p.getByLabel("뽑은 문체 지침").fill("짧게 끊는다."); await p.getByRole("button", { name: "문체 지침에 넣기" }).click(); assert.equal((await a.get(`/works/${w.id}`)).profile.style, ""); await p.getByRole("button", { name: "작품 설정 저장" }).click(); await p.getByText("작품 설정을 저장했습니다").waitFor(); assert.equal((await a.get(`/works/${w.id}`)).profile.style, "짧게 끊는다.");
});
test("F-AI-11 F-OPS-1 보내기 전에 비용과 참고한 것을 보여 주고, 한도를 넘으면 이유를 알리며 막는다", async () => {
  await open("한도", A); const id = L.db().prepare("SELECT id FROM users WHERE email='kim@example.test'").pluck().get(), old = L.db().prepare('SELECT "monthlyLimitMicros" FROM users WHERE id=?').pluck().get(id), n = L.db().prepare("SELECT count(*) FROM ai_runs").pluck().get(); L.db().prepare('UPDATE users SET "monthlyLimitMicros"=1 WHERE id=?').run(id);
  try { await end(); await p.getByRole("button", { name: "커서 뒤로 이어쓰기" }).click(); await p.locator(".toast").filter({ hasText: "한도" }).waitFor(); assert.equal(L.db().prepare("SELECT count(*) FROM ai_runs").pluck().get(), n); } finally { L.db().prepare('UPDATE users SET "monthlyLimitMicros"=? WHERE id=?').run(old, id); }
  await p.getByRole("button", { name: "커서 뒤로 이어쓰기" }).click(); await p.locator(".prop .basis summary").click(); await p.locator(".prop .basis li").first().waitFor();
});
test("브라우저 오류가 없다", () => assert.deepEqual(L.errors, []));
