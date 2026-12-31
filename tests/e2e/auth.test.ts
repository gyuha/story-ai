import test, { after } from "node:test";
import assert from "node:assert/strict";
import * as L from "./lib.ts";
after(L.close);

test("F-AUTH-1 F-AUTH-2 F-AUTH-3 F-AUTH-4 F-OPS-1 F-OPS-3 F-OPS-4 소유자가 패스키로 등록해 초대하고, 지인이 가입해 쓰다가 정지되고 복구된다", async () => {
  const octx = await L.browser.newContext({ locale: "ko-KR", permissions: ["clipboard-read", "clipboard-write"] }), o = await L.page(octx); await L.passkey(o);
  // 소유자: 패스키로만 등록된다.
  await o.goto(L.link("owner_setup")); await o.getByRole("heading", { name: "소유자 등록" }).waitFor(); assert.equal(await o.getByText("패스키 대신 비밀번호 쓰기").count(), 0);
  await o.getByLabel("이름").fill("소유자"); await o.getByLabel("이메일").fill("owner@example.test"); await o.getByRole("button", { name: "패스키 등록" }).click(); await o.getByRole("heading", { name: "내 작품" }).waitFor();
  await o.getByRole("button", { name: "로그아웃" }).click(); await o.getByRole("button", { name: "패스키로 로그인" }).click(); await o.getByRole("heading", { name: "내 작품" }).waitFor();
  // 초대 링크를 만든다.
  await o.getByRole("link", { name: "사용량과 초대" }).click(); await o.getByRole("button", { name: "초대 링크 만들기" }).click(); await o.getByLabel("월 한도(달러)", { exact: true }).fill("5"); await o.getByRole("button", { name: "만들기", exact: true }).click();
  const url = await o.getByLabel(/한 번만 쓸 수 있는 링크/).inputValue(); await o.getByRole("button", { name: "복사" }).click(); assert.equal(await o.evaluate(() => navigator.clipboard.readText()), url); await o.getByRole("button", { name: "닫기" }).click();
  await o.getByText("동작 중", { exact: false }).first().waitFor(); await o.getByText("시험용 AI로 동작 중입니다").waitFor();
  // 지인: 안내를 확인해야 가입된다.
  const gctx = await L.browser.newContext({ locale: "ko-KR" }), g = await L.page(gctx); await g.goto(url);
  await g.getByLabel("이름").fill("지인"); await g.getByLabel("이메일").fill("friend@example.test"); assert.equal(await g.getByRole("button", { name: "패스키 등록" }).isDisabled(), true);
  await g.getByLabel("읽었습니다").check(); await g.getByText("패스키 대신 비밀번호 쓰기").click(); await g.getByLabel("비밀번호", { exact: false }).first().fill(L.PW); await g.getByLabel("비밀번호 다시 입력").fill(L.PW); await g.getByRole("button", { name: "비밀번호로 등록" }).click();
  await g.getByRole("heading", { name: "내 작품" }).waitFor(); await g.getByText("한도 $5.00").waitFor(); assert.equal(await g.getByRole("link", { name: "사용량과 초대" }).count(), 0);
  const again = await L.page(await L.browser.newContext()); await again.goto(url); await again.getByRole("heading", { name: "링크를 쓸 수 없습니다" }).waitFor();
  // 다른 기기에서 로그인하고, 첫 기기에서 그 기기를 끊는다.
  const b = await L.page(await L.browser.newContext()); await b.goto(`${L.ORIGIN}/account`); await b.waitForURL(/\/login\?next=/); await b.getByLabel("이메일").fill("friend@example.test"); await b.getByLabel("비밀번호").fill("wrong-password-x"); await b.getByRole("button", { name: "비밀번호로 로그인" }).click(); await b.getByRole("alert").filter({ hasText: /./ }).first().waitFor();
  await b.getByLabel("비밀번호").fill(L.PW); await b.getByRole("button", { name: "비밀번호로 로그인" }).click(); await b.waitForURL(`${L.ORIGIN}/account`); await b.getByRole("heading", { name: "로그인된 기기" }).waitFor();
  await g.goto(`${L.ORIGIN}/account`); await g.getByRole("button", { name: "로그아웃", exact: true }).click(); await g.getByText("그 기기에서 로그아웃했습니다").waitFor(); await b.reload(); await b.waitForURL(/\/login/);
  // 정지하면 바로 끊기고, 풀고 복구 링크로 새로 등록한다.
  await o.reload(); await o.getByRole("button", { name: "지인 관리" }).click(); await o.getByRole("button", { name: "정지" }).click(); await o.getByText("정지됨").waitFor(); await g.reload(); await g.waitForURL(/\/login/);
  await o.getByRole("button", { name: "지인 관리" }).click(); await o.getByRole("button", { name: "정지 풀기" }).click(); await o.getByText("정지됨").waitFor({ state: "detached" });
  await o.getByRole("button", { name: "지인 관리" }).click(); await o.getByRole("button", { name: "복구 링크 만들기" }).click(); const rec = await o.getByLabel(/한 번만 쓸 수 있는 링크/).inputValue();
  await L.passkey(g); await g.goto(rec); await g.getByRole("heading", { name: "계정 복구" }).waitFor(); await g.getByRole("button", { name: "패스키 등록" }).click(); await g.getByRole("heading", { name: "내 작품" }).waitFor();
  assert.deepEqual(L.errors, []);
});
test("F-WORK-1 남의 작품 주소를 열면 내용 없이 찾을 수 없다고 나온다", async () => {
  const a = await L.person("lee"), b = await L.person("choi"), w = await a.post("/works", { title: "비밀 작품" });
  await b.p.goto(`${L.ORIGIN}/w/${w.id}/write/${w.episodeId}`); await b.p.getByRole("alert").first().waitFor(); assert.equal(await b.p.getByText("비밀 작품").count(), 0);
});
test("화면 응답에 보안 헤더가 있고 저장한 글의 스크립트는 실행되지 않는다", async () => {
  const a = await L.person("xss"), bad = `<img src=x onerror="window.__x=1"><script>window.__x=1</script>`, w = await a.post("/works", { title: bad }); await a.put(`/works/${w.id}/episodes/${w.episodeId}`, { version: 1, doc: L.para(bad) });
  const r = await fetch(`${L.ORIGIN}/login`), csp = r.headers.get("content-security-policy")!; assert.match(csp, /script-src 'self' 'nonce-/); assert.doesNotMatch(csp, /unsafe-eval/); assert.match(csp, /frame-ancestors 'none'/); assert.equal(r.headers.get("x-content-type-options"), "nosniff");
  await a.p.goto(`${L.ORIGIN}/w/${w.id}/write/${w.episodeId}`); await a.p.locator(".prose").filter({ hasText: "onerror" }).waitFor(); await a.p.goto(L.ORIGIN); await a.p.getByRole("heading", { name: "내 작품" }).waitFor(); assert.equal(await a.p.evaluate(() => (window as unknown as { __x?: number }).__x), undefined);
});
