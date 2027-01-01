import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { call, cookieOf, createLink, db, DIR, person, PW, ORIGIN } from "../helpers.ts";
import { open } from "../../src/server/db.ts";

const token = (limit = 1e6, hours = 1) => createLink("invite", { limit, hours }).split("#")[1];
const join = (t: string, email: string, x: object = {}) => call("POST", "/join", { token: t, email: `${email}@example.test`, name: email, password: PW, ...x });
const count = () => db().prepare("SELECT count(*) FROM users").pluck().get();
const owner = await person("owner", { owner: true });

test("F-AUTH-1 초대 없이는 어떤 경로로도 가입할 수 없다", async () => {
  const n = count();
  for (const p of ["/auth/sign-up/email", "/auth/sign-up/email/", "/auth/SIGN-UP/email", "/auth/sign-up%2Femail", "/auth/sign-in/social", "/auth/reset-password", "/auth/update-user", "/auth/list-sessions"])
    assert.ok((await call("POST", p, { email: "x@example.test", name: "x", password: PW })).status >= 400, p);
  assert.equal((await join("없는토큰", "x")).status, 403);
  assert.equal((await join(token(1, -1), "x")).status, 403, "만료된 링크");
  assert.equal((await call("POST", "/join", { token: token(), email: "x@example.test", name: "x", password: PW }, { origin: "https://evil.test" })).status, 403);
  assert.equal(count(), n);
});
test("F-AUTH-1 같은 링크를 동시에 열 번 써도 한 명만 가입된다", async () => {
  const t = token(7e6), n = count() as number;
  const r = await Promise.all(Array.from({ length: 10 }, (_, i) => join(t, `race${i}`, { role: "owner", monthlyLimitMicros: 9e9 })));
  assert.equal(r.filter((x) => x.status === 200).length, 1); assert.equal(count(), n + 1);
  assert.deepEqual(db().prepare("SELECT role, monthlyLimitMicros AS m FROM users WHERE email LIKE 'race%'").get(), { role: "member", m: 7e6 });
});
test("F-AUTH-1 가입에 실패한 링크는 다시 쓸 수 있다", async () => {
  const t = token(); assert.equal((await join(t, "OWNER")).status, 422); assert.equal((await join(t, "again")).status, 200);
});
test("F-AUTH-2 비밀번호 로그인과 연속 실패 제한", async () => {
  await person("kim");
  const r = await call("POST", "/auth/sign-in/email", { email: "kim@example.test", password: PW });
  assert.equal(r.status, 200); assert.match(r.headers.getSetCookie().join(), /HttpOnly.*SameSite=Lax/i);
  const wrong = await call("POST", "/auth/sign-in/email", { email: "kim@example.test", password: "wrong-password-1" });
  const none = await call("POST", "/auth/sign-in/email", { email: "nobody@example.test", password: "wrong-password-1" });
  assert.deepEqual([wrong.status, wrong.data], [none.status, none.data], "계정이 있는지 알 수 없어야 한다");
  const many = await Promise.all(Array.from({ length: 14 }, () => call("POST", "/auth/sign-in/email", { email: "kim@example.test", password: "wrong-password-1" })));
  assert.ok(many.filter((x) => x.status === 429).length >= 4);
});
test("F-AUTH-2 소유자는 웹에서 비밀번호로 등록할 수 없다", async () => {
  const t = createLink("owner_setup", { limit: 1, hours: 1 }).split("#")[1];
  assert.equal((await call("POST", "/access", { token: t })).data.passkeyOnly, true);
  assert.equal((await join(t, "boss")).status, 400);
  const rec = createLink("recovery", { userId: owner.id, hours: 1 }).split("#")[1];
  assert.equal((await join(rec, "")).status, 400);
});
test("F-AUTH-2 소유자가 없으면 서버 명령이 새로 만든다", async () => {
  const dir = fs.mkdtempSync(path.join(DIR, "new-")), env = { ...process.env, DATA_DIR: dir }; assert.equal(spawnSync("node", ["scripts/migrate.ts"], { env }).status, 0);
  const r = spawnSync("node", ["scripts/owner.ts", "password"], { input: "a@example.test\nnew-owner-password\nnew-owner-password\n", encoding: "utf8", env }); assert.equal(r.status, 0, r.stderr);
  const d = open(path.join(dir, "app.db")); assert.deepEqual(d.prepare("SELECT email,role,status,(SELECT count(*) FROM account WHERE userId=users.id) AS n FROM users").all(), [{ email: "a@example.test", role: "owner", status: "active", n: 1 }]); d.close();
});
test("F-AUTH-3 지인은 소유자가 만든 링크로 복구하고 이전 로그인은 끊긴다", async () => {
  const lee = await person("lee");
  await lee.post(`/admin/users/${lee.id}/recovery`, {}, 404);
  const { url } = await owner.post(`/admin/users/${lee.id}/recovery`);
  const t = url.split("#")[1], r = await call("POST", "/join", { token: t, password: "brand-new-password" });
  assert.equal(r.status, 200); await lee.get("/me", 401);
  assert.equal((await call("GET", "/me", undefined, { cookie: cookieOf(r) })).data.email, "lee@example.test");
  assert.equal((await call("POST", "/join", { token: t, password: "brand-new-password" })).status, 403, "한 번만 쓸 수 있다");
  assert.equal((await call("POST", "/auth/sign-in/email", { email: "lee@example.test", password: PW })).status, 401);
});
test("F-AUTH-4 로그인된 기기를 보고 하나씩 또는 모두 로그아웃한다", async () => {
  const p = await person("park"), more = async () => cookieOf(await call("POST", "/auth/sign-in/email", { email: "park@example.test", password: PW }));
  const c2 = await more(), c3 = await more(), me = (c: string) => call("GET", "/me", undefined, { cookie: c }).then((r) => r.status);
  const list = await p.get("/me/sessions"); assert.equal(list.length, 3); assert.equal(list.filter((s: any) => s.current).length, 1);
  assert.ok(!JSON.stringify(list).includes("token"));
  await p.del(`/me/sessions/${list.find((s: any) => !s.current).id}`); assert.equal([await me(c2), await me(c3)].filter((s) => s === 401).length, 1);
  await p.post("/me/sessions/clear", {}); assert.deepEqual([await me(c2), await me(c3), await me(p.cookie)], [401, 401, 200]);
  await p.del(`/me/sessions/${(await owner.get("/me/sessions"))[0].id}`, 404);
  await p.post("/me/sessions/clear", { all: true }); assert.equal(await me(p.cookie), 401);
});
test("F-OPS-3 소유자가 한도를 바꾸고 정지하면 바로 끊긴다", async () => {
  const c = await person("choi");
  await c.get("/admin/users", 404); await c.post("/admin/invites", { limit: 1 }, 404); await c.patch(`/admin/users/${c.id}`, { limit: 9e9 }, 404);
  await owner.patch(`/admin/users/${c.id}`, { limit: 3e6 }); assert.equal((await c.get("/me")).limit, 3e6);
  await owner.patch(`/admin/users/${c.id}`, { status: "suspended" }); await c.get("/me", 401);
  assert.notEqual((await call("POST", "/auth/sign-in/email", { email: "choi@example.test", password: PW })).status, 200);
  await owner.patch(`/admin/users/${owner.id}`, { status: "suspended" }, 400);
  const { url } = await owner.post("/admin/invites", { limit: 5e6 }); assert.ok(url.startsWith(`${ORIGIN}/join#`));
  const inv = (await owner.get("/admin/users")).invites; await owner.del(`/admin/invites/${inv[0].id}`);
});

test("F-AUTH-1 가입하는 동안 다른 저장이 끼어들어도 가입과 저장이 모두 남는다", async () => {
  const mine = setInterval(() => db().prepare("INSERT INTO settings(key,value_json,updated_at) VALUES('mix','1',1) ON CONFLICT(key) DO UPDATE SET updated_at=updated_at+1").run(), 3); let open = false;
  const watch = setInterval(() => { open ||= db().inTransaction; }, 1), other = new (await import("better-sqlite3")).default(process.env.DATA_DIR + "/app.db"), theirs = setInterval(() => other.prepare("INSERT INTO settings(key,value_json,updated_at) VALUES('other','1',1) ON CONFLICT(key) DO UPDATE SET updated_at=updated_at+1").run(), 5);
  try { for (let i = 0; i < 4; i++) await person(`mix${i}`); } finally { clearInterval(mine); clearInterval(watch); clearInterval(theirs); other.close(); }
  assert.equal(open, false, "비동기 작업 사이에 열린 트랜잭션이 없어야 한다"); assert.ok((db().prepare("SELECT updated_at FROM settings WHERE key='mix'").pluck().get() as number) > 5);
});
// 소유자의 로그인을 끊으므로 마지막에 둔다.
test("F-AUTH-2 소유자의 이메일과 비밀번호는 서버 명령으로만 정한다", async () => {
  const run = (...lines: string[]) => spawnSync("node", ["scripts/owner.ts", "password"], { input: lines.join("\n") + "\n", encoding: "utf8", env: process.env });
  const login = (email: string, password: string) => call("POST", "/auth/sign-in/email", { email, password }), all = () => db().prepare("SELECT count(*) FROM users").pluck().get(), n = all(), boss = await person("boss2");
  for (const bad of [["주소아님", "new-owner-password", "new-owner-password"], ["me@example.test", "short", "short"], ["me@example.test", "new-owner-password", "new-owner-passwore"], ["boss2@example.test", "new-owner-password", "new-owner-password"], ["me@example.test"]]) assert.equal(run(...bad).status, 1, bad.join());
  assert.equal((await login("owner@example.test", PW)).status, 200, "잘못 입력하면 바뀌지 않는다");
  db().prepare("INSERT INTO passkey(id,publicKey,userId,credentialID,counter,deviceType,backedUp) VALUES('pk','k',?,'c',0,'x',0)").run(owner.id);
  const r = run("Me@Example.test", "new-owner-password", "new-owner-password"); assert.equal(r.status, 0, r.stderr); assert.ok(!(r.stdout + r.stderr).includes("new-owner-password"));
  await owner.get("/me", 401); assert.equal((await login("owner@example.test", PW)).status, 401); const ok = await login("me@example.test", "new-owner-password"); assert.equal(ok.status, 200); await boss.get("/me");
  const me = (await call("GET", "/me", undefined, { cookie: cookieOf(ok) })).data; assert.deepEqual([me.role, me.passkeys.length, all()], ["owner", 1, (n as number) + 1]);
  assert.equal((await call("POST", "/me/password", { current: "new-owner-password", next: PW }, { cookie: cookieOf(ok) })).status, 200);
});
