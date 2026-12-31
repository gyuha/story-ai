import { z } from "zod";
import { db, getSetting, setSetting } from "../db.ts";
import { auth, createLink, joinWithPassword, peekLink } from "../auth.ts";
import { bad, HttpError, notFound, route } from "../http.ts";
import { monthStart, spentBy } from "../ai/budget.ts";

const micros = z.number().int().min(0).max(100_000_000_000);

route("POST", "/access", { access: "public", body: z.object({ token: z.string().max(200) }) }, ({ body }) => {
  const l = peekLink(body.token);
  if (!l) throw new HttpError(403, "link_invalid", "링크가 만료됐거나 이미 사용됐습니다. 보낸 사람에게 새 링크를 요청하세요.");
  const u = l.user_id ? (db().prepare("SELECT email,role FROM users WHERE id=?").get(l.user_id) as { email: string; role: string }) : undefined;
  return { purpose: l.purpose, email: u?.email ?? null, passkeyOnly: l.purpose === "owner_setup" || u?.role === "owner" };
});
route("POST", "/join", {
  access: "public",
  body: z.object({ token: z.string().max(200), email: z.string().max(200).default(""), name: z.string().trim().max(50).default(""), password: z.string().min(12, "비밀번호는 12자 이상이어야 합니다.").max(200) }),
}, ({ req, body }) => joinWithPassword(req, body));

route("GET", "/me", {}, ({ user }) => ({
  name: user.name, email: user.email, role: user.role, limit: user.monthlyLimitMicros, spent: spentBy(user.id),
  hasPassword: !!db().prepare("SELECT 1 FROM account WHERE userId=? AND providerId='credential'").get(user.id),
  passkeys: db().prepare("SELECT id,name,createdAt FROM passkey WHERE userId=? ORDER BY createdAt").all(user.id),
}));
route("POST", "/me/password", { body: z.object({ current: z.string().max(200), next: z.string().min(12, "비밀번호는 12자 이상이어야 합니다.").max(200) }) }, async ({ req, body, user }) => {
  if (user.role === "owner") throw bad("소유자 계정은 패스키만 사용합니다.");
  try { return await auth().api.changePassword({ body: { currentPassword: body.current, newPassword: body.next, revokeOtherSessions: true }, headers: req.headers, asResponse: true }); }
  catch { throw bad("현재 비밀번호를 확인하세요."); }
});
route("DELETE", "/me/passkeys/:id", {}, ({ user, p }) => {
  const n = db().prepare("SELECT count(*) FROM passkey WHERE userId=?").pluck().get(user.id) as number;
  const pw = db().prepare("SELECT 1 FROM account WHERE userId=? AND providerId='credential'").get(user.id);
  if (n < 2 && !pw) throw bad("하나뿐인 패스키는 지울 수 없습니다. 새 패스키를 먼저 등록하세요.");
  if (!db().prepare("DELETE FROM passkey WHERE id=? AND userId=?").run(p.id, user.id).changes) throw notFound();
});
route("GET", "/me/sessions", {}, ({ user }) =>
  (db().prepare("SELECT id,userAgent,createdAt,updatedAt FROM session WHERE userId=? AND expiresAt>? ORDER BY updatedAt DESC").all(user.id, new Date().toISOString()) as { id: string }[])
    .map((s) => ({ ...s, current: s.id === user.sessionId })));
route("DELETE", "/me/sessions/:id", {}, ({ user, p }) => {
  if (!db().prepare("DELETE FROM session WHERE id=? AND userId=?").run(p.id, user.id).changes) throw notFound();
});
route("POST", "/me/sessions/clear", { body: z.object({ all: z.boolean().default(false) }) }, ({ user, body }) => {
  db().prepare("DELETE FROM session WHERE userId=? AND (? OR id<>?)").run(user.id, body.all ? 1 : 0, user.sessionId);
});

// 소유자 화면
route("GET", "/admin/users", { access: "owner" }, () => ({
  users: (db().prepare("SELECT id,name,email,role,status,monthlyLimitMicros AS \"limit\",createdAt FROM users ORDER BY role DESC, createdAt").all() as { id: string }[]).map((u) => ({ ...u, spent: spentBy(u.id) })),
  invites: db().prepare("SELECT substr(token_hash,1,12) AS id, monthly_limit_micros AS \"limit\", expires_at AS expiresAt FROM access_links WHERE purpose='invite' AND used_at IS NULL AND expires_at>? ORDER BY expires_at").all(Date.now()),
  globalLimit: getSetting("global_limit_micros", 100_000_000), monthStart: monthStart(),
}));
route("POST", "/admin/invites", { access: "owner", body: z.object({ limit: micros }) }, ({ body }) => ({ url: createLink("invite", { limit: body.limit, hours: 72 }) }));
route("DELETE", "/admin/invites/:id", { access: "owner" }, ({ p }) => {
  if (!db().prepare("DELETE FROM access_links WHERE purpose='invite' AND used_at IS NULL AND substr(token_hash,1,12)=?").run(p.id).changes) throw notFound();
});
route("PATCH", "/admin/users/:id", { access: "owner", body: z.object({ limit: micros.optional(), status: z.enum(["active", "suspended"]).optional() }) }, ({ p, body, user }) => {
  if (body.status && p.id === user.id) throw bad("자기 계정은 정지할 수 없습니다.");
  db().transaction(() => {
    if (!db().prepare("UPDATE users SET monthlyLimitMicros=coalesce(?,monthlyLimitMicros), status=coalesce(?,status), updatedAt=? WHERE id=?").run(body.limit ?? null, body.status ?? null, new Date().toISOString(), p.id).changes) throw notFound();
    if (body.status === "suspended") {
      db().prepare("DELETE FROM session WHERE userId=?").run(p.id);
      db().prepare("UPDATE ai_runs SET cancel_requested=1 WHERE user_id=? AND status IN ('queued','running')").run(p.id);
    }
  }).immediate();
});
route("POST", "/admin/users/:id/recovery", { access: "owner", body: z.object({}) }, ({ p, user }) => {
  if (p.id === user.id) throw bad("소유자 계정은 서버에서 `node scripts/owner.ts recover`로 복구합니다.");
  if (!db().prepare("SELECT 1 FROM users WHERE id=?").get(p.id)) throw notFound();
  return { url: createLink("recovery", { userId: p.id, hours: 24 }) };
});
route("PUT", "/admin/global-limit", { access: "owner", body: z.object({ limit: micros }) }, ({ body }) => { setSetting("global_limit_micros", body.limit); });
