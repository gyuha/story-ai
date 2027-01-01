import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import mammoth from "mammoth";
import type { CDPSession, Page } from "playwright";
import * as L from "./lib.ts";
let a: Awaited<ReturnType<typeof L.person>>, p: Page;
before(async () => { a = await L.person("kim"); p = a.p; }); after(L.close);
const open = async (title: string, ...lines: string[]) => { const w = await a.post("/works", { title }); if (lines.length) await a.put(`/works/${w.id}/episodes/${w.episodeId}`, { version: 1, doc: L.para(...lines) }); await p.goto(`${L.ORIGIN}/w/${w.id}/write/${w.episodeId}`); await p.locator(".prose").waitFor(); return w as { id: string; volumeId: string; episodeId: string }; };
const saved = (q: Page = p) => q.locator('[data-state="saved"]').waitFor(), end = async (q: Page = p) => { await q.locator(".prose").click(); await q.keyboard.press("ControlOrMeta+End"); };

test("F-WORK-1 F-WORK-2 F-EDIT-1 F-EDIT-3 F-OUT-1 작품을 만들어 쓰고, 회차와 순서를 바꾸고, DOCX로 내보낸다", async () => {
  await p.goto(L.ORIGIN); await p.getByRole("button", { name: "빈 원고로 시작" }).click(); await p.getByLabel(/작품 제목/).fill("첫 작품"); await p.getByRole("button", { name: "시작", exact: true }).click(); await p.locator(".prose").waitFor();
  await p.locator(".prose").click(); await p.keyboard.type("첫 문장이다."); await p.keyboard.press("Enter"); await p.keyboard.type("***"); await p.keyboard.press("Enter"); await p.keyboard.type("둘째 장면이다.");
  const t = Date.now(); await saved(); assert.ok(Date.now() - t < 3000); await p.locator('[data-count="15"]').waitFor(); await p.getByText(/공백 제외 13자/).waitFor();
  const [, , wid, , ep] = new URL(p.url()).pathname.split("/"); assert.match(L.bodyOf(ep), /^첫 문장이다\.\n.*\n둘째 장면이다\.$/s);
  await p.reload(); await p.locator(".prose hr").waitFor();
  await p.getByRole("button", { name: "회차 추가" }).click(); await p.locator(".prose").filter({ hasText: /^$/ }).waitFor(); await p.getByLabel("회차 제목").fill("둘째 날"); await p.keyboard.press("Enter"); await p.getByRole("button", { name: /2화\s*둘째 날/ }).waitFor();
  await p.locator(".prose").click(); await p.keyboard.type("둘째 회차 본문"); await saved();
  await p.getByRole("button", { name: "권과 순서" }).click(); await p.getByRole("button", { name: "둘째 날 위로" }).click(); await p.getByRole("button", { name: "순서 저장" }).click(); await p.getByText("순서를 저장했습니다").waitFor(); await p.getByRole("button", { name: "닫기", exact: true }).click(); await p.getByRole("button", { name: /1화\s*둘째 날/ }).waitFor(); assert.equal(L.bodyOf(ep).includes("첫 문장이다."), true);
  await p.getByRole("button", { name: "작품 설정" }).click(); const d = p.waitForEvent("download"); await p.getByRole("link", { name: "내보내기" }).click(); const f = await (await d).path(), text = (await mammoth.extractRawText({ path: f })).value;
  assert.ok(text.indexOf("둘째 회차 본문") >= 0 && text.indexOf("둘째 회차 본문") < text.indexOf("첫 문장이다.")); assert.ok(wid);
});
test("F-EDIT-1 연결이 끊긴 동안 쓴 글은 브라우저에 남고, 새로고침하거나 다시 연결되면 저장된다", async () => {
  const w = await open("끊김", "처음"); await a.ctx.setOffline(true); await end(); await p.keyboard.type(" 끊긴 채 쓴 글"); await p.locator('[data-state="offline"]').waitFor(); assert.equal(L.bodyOf(w.episodeId), "처음");
  await a.ctx.setOffline(false); await saved(); assert.equal(L.bodyOf(w.episodeId), "처음 끊긴 채 쓴 글");
  // 서버로 보내기 전에 탭이 닫힌 경우
  await a.ctx.setOffline(true); await end(); await p.keyboard.type(" 닫힌 탭"); await p.waitForTimeout(500); await p.close(); await a.ctx.setOffline(false);
  p = await L.page(a.ctx); await p.goto(`${L.ORIGIN}/w/${w.id}/write/${w.episodeId}`); await p.getByText("되살렸습니다").waitFor(); await saved(); await L.until(() => L.bodyOf(w.episodeId) === "처음 끊긴 채 쓴 글 닫힌 탭");
});
test("F-EDIT-1 서버를 강제로 끄고 다시 켜도 쓰던 글을 잃지 않는다", async () => {
  const w = await open("강제 종료", "처음"); L.web.kill("SIGKILL"); await end(); await p.keyboard.type(" 서버가 꺼진 동안"); await p.locator('[data-state="offline"]').waitFor(); await L.restartWeb(); await saved(); assert.equal(L.bodyOf(w.episodeId), "처음 서버가 꺼진 동안");
});
test("F-EDIT-1 쉬지 않고 쓰는 동안에도 10초마다 저장된다", async () => {
  const w = await open("계속 쓰기"); await p.locator(".prose").click(); const t = Date.now(); let at = 0; while (Date.now() - t < 13_000 && !at) { await p.keyboard.type("가"); await p.waitForTimeout(150); if (L.bodyOf(w.episodeId)) at = Date.now() - t; } assert.ok(at > 5000 && at < 12_500, `첫 저장 ${at}ms`);
});
test("F-EDIT-4 두 탭에서 같은 회차를 고치면 양쪽을 보여 주고 고르게 한다", async () => {
  const w = await open("충돌", "바탕"), q = await L.page(a.ctx); await q.goto(p.url()); await q.locator(".prose").filter({ hasText: "바탕" }).waitFor(); await end(); await p.keyboard.type(" 첫째 탭"); await saved();
  await end(q); await q.keyboard.type(" 둘째 탭"); const d = q.getByRole("dialog"); await d.getByText("같은 회차가 다른 곳에서 고쳐졌습니다").waitFor(); assert.equal(L.bodyOf(w.episodeId), "바탕 첫째 탭"); await d.getByText("첫째 탭").waitFor(); await d.getByText("둘째 탭").waitFor();
  await d.getByRole("button", { name: "이 화면의 글로 계속" }).click(); await saved(q); assert.equal(L.bodyOf(w.episodeId), "바탕 둘째 탭"); await end(q); await q.keyboard.type("!"); await saved(q); assert.equal(L.bodyOf(w.episodeId), "바탕 둘째 탭!");
  await q.getByRole("button", { name: "이력" }).click(); await q.getByText("충돌 때 고르지 않은 글").first().waitFor(); await q.close();
});
test("F-EDIT-2 이력을 비교하고 복원하면 직전 원고도 남는다", async () => {
  const w = await open("이력", "옛 문장"); await p.getByRole("button", { name: "이력" }).click(); await p.getByRole("button", { name: "지금 원고 남기기" }).click(); await p.getByText("이력에 남겼습니다").waitFor(); await p.getByRole("button", { name: "닫기", exact: true }).click();
  await end(); await p.keyboard.type(" 새 문장"); await saved(); await p.getByRole("button", { name: "이력" }).click(); await p.getByRole("button", { name: /직접 남김/ }).click(); await p.locator(".old ins").filter({ hasText: "새 문장" }).waitFor(); await p.getByRole("button", { name: "이 원고로 복원" }).click(); await p.getByText("복원했습니다").waitFor(); assert.equal(L.bodyOf(w.episodeId), "옛 문장"); assert.equal((await p.locator(".prose").innerText()).trim(), "옛 문장");
  await p.getByRole("button", { name: "이력" }).click(); await p.getByRole("button", { name: /복원 전/ }).waitFor(); await p.getByRole("button", { name: "닫기", exact: true }).click();
});
test("F-EDIT-6 고른 문장에 메모를 달고 내보낸 파일에는 넣지 않는다", async () => {
  const w = await open("메모", "메모할 문장이다."); await p.locator(".prose p").first().click({ clickCount: 3 }); await p.getByRole("button", { name: "메모", exact: true }).click(); await p.getByLabel(/내용/).fill("나중에 고칠 것"); await p.getByRole("button", { name: "저장", exact: true }).click(); await p.locator(".memo").waitFor(); await saved(); await p.reload(); await p.locator(".memo").click(); assert.equal(await p.getByLabel(/내용/).inputValue(), "나중에 고칠 것"); await p.getByRole("button", { name: "닫기", exact: true }).click();
  await p.getByRole("button", { name: "AI 열기" }).click(); await p.getByRole("tab", { name: "참고" }).click(); await p.getByText("나중에 고칠 것").waitFor(); await p.getByRole("button", { name: "AI 닫기" }).click();
  const r = await a.ctx.request.get(`${L.ORIGIN}/api/works/${w.id}/export?scope=episode&id=${w.episodeId}&format=txt`), t = await r.text(); assert.match(t, /메모할 문장이다/); assert.doesNotMatch(t, /나중에/);
});
test("F-EDIT-5 F-WORK-5 두 글자로 찾아 원고로 가고, 골라서 바꾼 뒤 한 번에 되돌린다", async () => {
  const w = await open("검색", "서고의 문이 열렸다.", "서고는 비어 있었다."); await p.getByRole("button", { name: "검색", exact: true }).click(); await p.getByLabel(/에서 찾기/).fill("서고"); await p.getByText("1개를 찾았습니다").waitFor(); await p.locator(".lines .link").first().click(); await p.waitForFunction(() => getSelection()?.toString() === "서고");
  await p.getByRole("button", { name: "검색", exact: true }).click(); await p.getByLabel("찾을 말").fill("서고"); await p.getByLabel("바꿀 말").fill("창고"); await p.getByRole("button", { name: "미리 보기" }).click(); await p.getByRole("checkbox").nth(1).uncheck(); await p.getByRole("button", { name: "1곳 바꾸기" }).click(); await p.getByText("1곳을 바꿨습니다").waitFor(); assert.equal(L.bodyOf(w.episodeId), "창고의 문이 열렸다.\n서고는 비어 있었다.");
  await p.getByRole("button", { name: "한 번에 되돌리기" }).click(); await p.getByText("되돌렸습니다").waitFor(); assert.equal(L.bodyOf(w.episodeId), "서고의 문이 열렸다.\n서고는 비어 있었다.");
});
test("F-WORK-3 F-WORK-4 F-OUT-2 작품 설정을 저장하고, 파일에서 회차를 가져오고, 지운 회차를 되돌린다", async () => {
  const w = await open("설정과 휴지통", "본문"); await p.getByRole("button", { name: "작품 설정" }).click(); await p.getByLabel("장르").fill("로맨스 판타지"); await p.getByLabel(/쓰지 않을 표현/).fill("갑자기, 문득"); await p.getByLabel("회차 목표 글자 수").fill("4000"); await p.getByRole("button", { name: "작품 설정 저장" }).click(); await p.getByText("작품 설정을 저장했습니다").waitFor(); const got = await a.get(`/works/${w.id}`); assert.deepEqual([got.profile.genre, got.profile.banned, got.profile.goal], ["로맨스 판타지", ["갑자기", "문득"], 4000]);
  await p.getByRole("button", { name: /이 작품에 가져오기/ }).click(); await p.getByLabel(/TXT 또는 DOCX/).setInputFiles({ name: "원고.txt", mimeType: "text/plain", buffer: Buffer.from("1화 첫눈\n눈이 왔다.\n\n2화 발자국\n발자국이 있었다.\n") }); await p.getByRole("button", { name: "회차로 나눠 보기" }).click(); await p.getByRole("button", { name: "2개 회차 가져오기" }).click(); await p.getByText("회차를 가져왔습니다").waitFor(); assert.equal((await a.get(`/works/${w.id}`)).volumes.flatMap((v: { episodes: unknown[] }) => v.episodes).length, 3);
  await p.getByRole("button", { name: "권과 순서" }).click(); await p.getByRole("button", { name: /발자국 휴지통으로/ }).click(); await p.getByRole("button", { name: /발자국 휴지통으로/ }).waitFor({ state: "detached" }); await p.goto(`${L.ORIGIN}/trash`); await p.getByRole("button", { name: "되돌리기" }).click(); await p.getByText("되돌렸습니다").waitFor(); assert.equal((await a.get(`/works/${w.id}`)).volumes.flatMap((v: { episodes: unknown[] }) => v.episodes).length, 3);
});
/** 글이 화면 안에 보이는지 */
const inView = (t: string) => p.waitForFunction((t) => { const e = [...document.querySelectorAll(".prose p")].find((x) => x.textContent!.includes(t)), b = document.querySelector(".keep .scroll")!.getBoundingClientRect(), r = e?.getBoundingClientRect(); return !!r?.height && r.top >= b.top - 40 && r.bottom <= b.bottom; }, t);
const long = (n: number) => Array.from({ length: n }, (_, i) => `${i + 1}번째 문단이다. 린은 서고의 문을 밀었다.`);
test("F-EDIT-1 다른 메뉴에 다녀오거나 새로고침해도 쓰던 자리와 되돌리기 기록이 남는다", async () => {
  const w = await open("쓰던 자리", ...long(80)); await inView("80번째 문단"); await p.keyboard.type("끝."); await saved(); assert.match(L.bodyOf(w.episodeId), /밀었다\.끝\.$/);
  await p.locator(".prose p").nth(39).click({ position: { x: 560, y: 12 } }); await p.keyboard.type(" 가운데."); await p.waitForTimeout(500);
  await p.getByRole("link", { name: "설정집" }).click(); await p.locator(".prose").waitFor({ state: "hidden" }); await p.getByRole("link", { name: "원고" }).click(); await inView("40번째 문단"); await p.keyboard.type(" 다녀와서."); await saved(); assert.match(L.bodyOf(w.episodeId), /40번째.*밀었다\. 가운데\. 다녀와서\.\n41번째/);
  await p.keyboard.press("ControlOrMeta+z"); await p.keyboard.press("ControlOrMeta+z"); await saved(); assert.match(L.bodyOf(w.episodeId), /40번째.*밀었다\.\n41번째/);
  await p.waitForTimeout(500); await p.reload(); await p.locator(".prose").waitFor(); await inView("40번째 문단"); await p.keyboard.type(" 다시 열고."); await saved(); assert.match(L.bodyOf(w.episodeId), /40번째.*밀었다\. 다시 열고\.\n41번째/);
  const two = await a.post(`/works/${w.id}/episodes`, { volumeId: w.volumeId, title: "둘째" }); await p.reload(); await p.getByRole("button", { name: /2화\s*둘째/ }).click(); await p.waitForURL(`**/${two.id}`); await p.locator(".prose").filter({ hasText: /^$/ }).waitFor(); await p.getByRole("button", { name: /^1화/ }).click(); await inView("40번째 문단");
});
test("F-EDIT-5 숨겨 둔 원고도 다른 화면에서 바꾼 글을 따라간다", async () => {
  const w = await open("숨은 원고", "서고의 문이 열렸다."); await p.getByRole("button", { name: "검색", exact: true }).click(); await p.getByLabel("찾을 말").fill("서고"); await p.getByLabel("바꿀 말").fill("창고"); await p.getByRole("button", { name: "미리 보기" }).click(); await p.getByRole("button", { name: "1곳 바꾸기" }).click(); await p.getByText("1곳을 바꿨습니다").waitFor();
  await p.getByRole("link", { name: "원고" }).click(); await p.locator(".prose").filter({ hasText: "창고의 문이" }).waitFor(); await end(); await p.keyboard.type(" 이어서."); await saved(); assert.equal(L.bodyOf(w.episodeId), "창고의 문이 열렸다. 이어서.");
});
test("F-AI-3 문장 도구는 맨 윗줄과 화면보다 긴 선택에서도 잘리지 않고, Esc로 닫는다", async () => {
  await open("문장 도구", ...long(60)); const tool = p.getByRole("toolbar", { name: "고른 문장" }), fits = async (n: string) => { await tool.getByText(/최대 \$/).waitFor(); await L.until(async () => { const [t, b] = await Promise.all([tool.boundingBox(), p.locator(".keep .scroll").boundingBox()]); return !!t && !!b && t.x >= b.x && t.y >= b.y && t.x + t.width <= b.x + b.width && t.y + t.height <= b.y + b.height; }).catch(() => assert.fail(`${n}에서 잘림`)); };
  await p.locator(".keep .scroll").evaluate((e) => { e.scrollTop = document.querySelectorAll<HTMLElement>(".prose p")[20].offsetTop + 70; }); const top = await p.evaluate(() => { const y = document.querySelector(".keep .scroll")!.getBoundingClientRect().top; return [...document.querySelectorAll(".prose p")].findIndex((e) => e.getBoundingClientRect().top >= y); });
  await p.locator(".prose p").nth(top).click({ clickCount: 3 }); await fits("맨 윗줄"); await p.getByRole("button", { name: "AI 열기" }).click(); await fits("AI 창"); await p.getByRole("button", { name: "AI 닫기" }).click(); await p.locator(".prose p").nth(top).click(); await tool.waitFor({ state: "detached" });
  await p.keyboard.press("ControlOrMeta+a"); await fits("전체 선택"); await p.keyboard.press("Escape"); await tool.waitFor({ state: "detached" }); assert.ok(await p.locator(".prose").evaluate((e) => e === document.activeElement));
});

const LS = [..."ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ"], T = ["", ..."ㄱㄲㄳㄴㄵㄶㄷㄹㄺㄻㄼㄽㄾㄿㅀㅁㅂㅄㅅㅆㅇㅈㅊㅋㅌㅍㅎ"];
/** 두벌식 조합 과정을 흉내 낸다. 받침이 다음 글자로 넘어가는 순간을 포함한다. */
async function ime(c: CDPSession, text: string) {
  const comp = (t: string) => c.send("Input.imeSetComposition", { text: t, selectionStart: t.length, selectionEnd: t.length }), commit = (t: string) => c.send("Input.insertText", { text: t }); let open = "";
  for (const ch of text) { const n = ch.charCodeAt(0) - 0xac00; if (n < 0 || n > 11171) { if (open) await commit(open); open = ""; await commit(ch); continue; } const l = Math.floor(n / 588);
    if (open) { const k = T.indexOf(LS[l]); if ((open.charCodeAt(0) - 0xac00) % 28 === 0 && k > 0) await comp(String.fromCharCode(open.charCodeAt(0) + k)); await commit(open); }
    await comp(LS[l]); await comp(String.fromCharCode(0xac00 + n - (n % 28))); if (n % 28) await comp(ch); open = ch; await p.waitForTimeout(20); } if (open) await commit(open);
}
test("F-EDIT-1 원고에서 오른쪽 버튼을 누르면 편집 메뉴가 나오고, 누른 자리에 붙여 넣는다", async () => {
  const w = await open("편집 메뉴", "첫 줄이다.", "", "셋째 줄이다."), menu = p.getByRole("menu", { name: "원고 편집" }), item = (name: string) => menu.getByRole("menuitem", { name }), line = (i: number) => p.locator(".prose p").nth(i), body = (t: string) => L.until(() => L.bodyOf(w.episodeId) === t, 15_000, t);
  await line(1).click({ button: "right" }); await menu.waitFor(); for (const n of ["잘라내기", "복사", "굵게", "메모 달기"]) assert.ok(await item(n).isDisabled(), n); await p.keyboard.press("Escape"); await menu.waitFor({ state: "detached" }); assert.ok(await p.locator(".prose").evaluate((e) => e === document.activeElement));
  await line(0).click({ clickCount: 3 }); await p.getByRole("toolbar", { name: "고른 문장" }).waitFor(); await line(0).click({ button: "right", position: { x: 20, y: 12 } }); await menu.waitFor(); assert.equal(await p.locator(".tool").count(), 0, "메뉴가 열리면 문장 도구는 비킨다"); await item("복사").click();
  await line(1).click({ button: "right" }); await item("붙여넣기").click(); await body("첫 줄이다.\n첫 줄이다.\n셋째 줄이다."); await p.locator(".prose").click({ button: "right", position: { x: 20, y: 12 } }); await item("실행 취소").click(); await body("첫 줄이다.\n\n셋째 줄이다.");
  await line(1).click({ button: "right" }); await item("장면 나누기").click(); await L.until(() => L.bodyOf(w.episodeId).includes("***")); await p.locator(".scroll").click({ button: "right", position: { x: 6, y: 300 } }); await item("모두 선택").click(); await p.locator(".prose").click({ button: "right", position: { x: 20, y: 12 } }); await item("잘라내기").click(); await L.until(() => L.bodyOf(w.episodeId).trim() === "");
  await p.locator(".prose").click({ button: "right", position: { x: 20, y: 12 } }); await item("붙여넣기").click(); await L.until(() => /^첫 줄이다\.\n[\s\S]*\*\*\*[\s\S]*\n셋째 줄이다\.$/.test(L.bodyOf(w.episodeId)), 15_000, "장면 나누기를 지킨 붙여넣기");
  await p.evaluate(() => navigator.clipboard.writeText("밖에서 온 글")); await line(0).click({ button: "right", position: { x: 20, y: 12 } }); await p.keyboard.press("ArrowUp"); await p.keyboard.press("Escape"); await end(); await p.keyboard.press("Enter"); await p.locator(".prose p").last().click({ button: "right" }); await item("붙여넣기").click(); await L.until(() => L.bodyOf(w.episodeId).endsWith("\n밖에서 온 글"));
  await p.getByLabel("회차 제목").click({ button: "right" }); assert.equal(await menu.count(), 0, "제목 칸은 브라우저 메뉴를 쓴다"); await p.keyboard.press("Escape");
});
test("F-EDIT-1 F-BIBLE-3 한글을 조합하는 동안 자동 저장과 이름 표시가 일어나도 글자가 깨지지 않는다", async () => {
  const w = await open("입력기"); await a.post(`/works/${w.id}/bible`, { kind: "character", name: "린" }); await a.post(`/works/${w.id}/bible`, { kind: "character", name: "칼리안" }); await p.reload(); await p.locator(".prose").click(); const c = await a.ctx.newCDPSession(p), t = "린은 칼리안이 준 펜을 들었다. 황제가 값을 물었고 린이 답했다. 어린 린의 눈이 값을 읽었다. ".repeat(2).trim();
  await ime(c, t); await saved(); assert.equal(L.bodyOf(w.episodeId), t); assert.equal(await p.locator(".prose").innerText(), t); assert.deepEqual([...new Set(await p.locator(".nm").allInnerTexts())].sort(), ["린", "칼리안"]);
});
test("브라우저 오류가 없다", () => { assert.deepEqual(L.errors, []); });
