import { betterAuth } from "better-auth";
import { APIError } from "better-auth/api";
import { passkey } from "@better-auth/passkey";
import { SqliteDialect } from "kysely";
import { createHash, randomBytes } from "node:crypto";
import { db, newId } from "./db.ts";
import { APP_ORIGIN, secret } from "./secrets.ts";
import type { User } from "./http.ts";

export const hash = (t: string) => createHash("sha256").update(t).digest("hex");
export type Purpose = "invite" | "recovery" | "owner_setup";
type Link = { purpose: Purpose; user_id: string | null; monthly_limit_micros: number | null };

export function createLink(purpose: Purpose, opt: { userId?: string; limit?: number; hours: number }) {
  const token = randomBytes(32).toString("base64url");
  db().prepare("INSERT INTO access_links(token_hash,purpose,user_id,monthly_limit_micros,expires_at) VALUES(?,?,?,?,?)")
    .run(hash(token), purpose, opt.userId ?? null, opt.limit ?? null, Date.now() + opt.hours * 3600_000);
  // 토큰은 # 뒤에 둔다. 서버와 중계 기록에 남지 않는다.
  return `${APP_ORIGIN}/join#${token}`;
}
export const peekLink = (t: string) =>
  db().prepare("SELECT purpose,user_id,monthly_limit_micros FROM access_links WHERE token_hash=? AND used_at IS NULL AND expires_at>?").get(hash(t), Date.now()) as Link | undefined;
const claim = (t: string) =>
  db().prepare("UPDATE access_links SET used_at=? WHERE token_hash=? AND used_at IS NULL AND expires_at>? RETURNING purpose,user_id,monthly_limit_micros").get(Date.now(), hash(t), Date.now()) as Link | undefined;
const release = (t: string) => db().prepare("UPDATE access_links SET used_at=NULL WHERE token_hash=?").run(hash(t));

const denied = () => new APIError("FORBIDDEN", { message: "링크가 만료됐거나 이미 사용됐습니다." });
const role = (l: Link) => (l.purpose === "owner_setup" ? "owner" : "member");
const context = (raw?: string | null) => {
  try {
    const c = JSON.parse(raw || "{}") as { token?: unknown; email?: unknown; name?: unknown };
    return { token: String(c.token ?? ""), email: String(c.email ?? "").trim().toLowerCase(), name: String(c.name ?? "").trim().normalize("NFC") };
  } catch { throw denied(); }
};

function build() {
  const key = secret("AUTH_SECRET");
  if (!key) throw new Error("AUTH_SECRET이 없습니다. `node scripts/setup.ts`를 먼저 실행하세요.");
  return betterAuth({
    // DB를 그대로 넘기면 라이브러리가 비동기 작업 내내 트랜잭션을 연다. 연결이 하나라서 그 사이의 원고 저장까지 함께 취소될 수 있고,
    // 다른 프로세스가 쓰면 가입이 실패한다. 그래서 트랜잭션을 끄고, 가입이 중간에 실패하면 아래에서 직접 정리한다.
    database: { dialect: new SqliteDialect({ database: db() }), type: "sqlite", transaction: false },
    baseURL: APP_ORIGIN,
    trustedOrigins: [APP_ORIGIN],
    secret: key,
    telemetry: { enabled: false },
    logger: { disabled: true },
    emailAndPassword: { enabled: true, minPasswordLength: 12, maxPasswordLength: 200 },
    // 공개 가입 경로를 닫는다. 서버 안에서 부르는 auth.api는 그대로 동작한다.
    disabledPaths: ["/sign-up/email"],
    session: { expiresIn: 60 * 60 * 24 * 30, updateAge: 60 * 60 * 24 },
    // 터널에서만 접근할 때 켠다. 그렇지 않으면 접속 IP를 속일 수 있다.
    advanced: { ipAddress: process.env.TRUST_CF_IP === "1" ? { ipAddressHeaders: ["cf-connecting-ip"] } : { disableIpTracking: true } },
    rateLimit: { enabled: process.env.TRUST_CF_IP === "1", customRules: { "/sign-in/email": { window: 60, max: 10 }, "/get-session": false } },
    user: {
      modelName: "users",
      additionalFields: {
        role: { type: "string", defaultValue: "member", input: false },
        status: { type: "string", defaultValue: "active", input: false },
        monthlyLimitMicros: { type: "number", defaultValue: 0, input: false },
      },
    },
    databaseHooks: {
      session: {
        create: {
          before: async (s) => {
            const u = db().prepare("SELECT status FROM users WHERE id=?").pluck().get(s.userId);
            if (u !== "active") throw new APIError("FORBIDDEN", { message: "사용할 수 없는 계정입니다." });
          },
        },
      },
    },
    plugins: [
      passkey({
        rpID: new URL(APP_ORIGIN).hostname, rpName: "웹소설 작업실", origin: APP_ORIGIN,
        registration: {
          requireSession: false,
          resolveUser: async ({ context: raw }) => {
            const c = context(raw), link = peekLink(c.token);
            if (!link) throw denied();
            if (link.purpose === "recovery") {
              const u = db().prepare("SELECT id,email FROM users WHERE id=?").get(link.user_id) as { id: string; email: string };
              return { id: u.id, name: u.email };
            }
            if (!/^\S+@\S+\.\S+$/.test(c.email) || !c.name) throw new APIError("BAD_REQUEST", { message: "이름과 이메일을 확인하세요." });
            return { id: newId(), name: c.email };
          },
          afterVerification: async ({ ctx, context: raw, user }) => {
            if (!raw) return; // 로그인한 사용자가 패스키를 더하는 경우
            const c = context(raw), link = claim(c.token);
            if (!link) throw denied();
            try {
              if (link.purpose === "recovery") { resetAccess(link.user_id!); return { userId: link.user_id! }; }
              const u = await ctx.context.internalAdapter.createUser({
                id: user.id, email: c.email, name: c.name, emailVerified: false,
                role: role(link), status: "active", monthlyLimitMicros: link.monthly_limit_micros ?? 0,
              } as never, { method: "passkey" } as never);
              return { userId: u.id };
            } catch (e) { release(c.token); throw e; }
          },
        },
      }),
    ],
  });
}
let instance: ReturnType<typeof build> | undefined;
export const auth = () => (instance ??= build());

/** 잃어버린 기기나 새어 나간 비밀번호로 다시 들어오지 못하게 이전 로그인 수단을 모두 지운다. */
function resetAccess(userId: string) {
  db().transaction(() => {
    db().prepare("DELETE FROM passkey WHERE userId=?").run(userId);
    db().prepare("DELETE FROM account WHERE userId=? AND providerId='credential'").run(userId);
    db().prepare("DELETE FROM session WHERE userId=?").run(userId);
  })();
}

const hashPassword = async (password: string) => (await auth().$context).password.hash(password);
function putPassword(userId: string, hashed: string) {
  const now = new Date().toISOString(), done = db().prepare("UPDATE account SET password=?, updatedAt=? WHERE userId=? AND providerId='credential'").run(hashed, now, userId);
  if (!done.changes) db().prepare("INSERT INTO account(id,accountId,providerId,userId,password,createdAt,updatedAt) VALUES(?,?,'credential',?,?,?,?)").run(newId(), userId, userId, hashed, now, now);
}

/** 서버 명령에서만 부른다. 소유자가 없으면 만들고, 있으면 이메일과 비밀번호를 바꾼다. 패스키는 그대로 두고 로그인은 모두 끊는다. */
export async function setOwnerPassword(email: string, password: string): Promise<"created" | "changed"> {
  const hashed = await hashPassword(password), now = new Date().toISOString();
  return db().transaction(() => {
    const owner = db().prepare("SELECT id FROM users WHERE role='owner'").pluck().get() as string | undefined, id = owner ?? newId();
    if (db().prepare("SELECT 1 FROM users WHERE email=? AND id<>?").get(email, id)) throw new Error("다른 사용자가 쓰고 있는 이메일입니다.");
    if (owner) db().prepare("UPDATE users SET email=?, updatedAt=? WHERE id=?").run(email, now, id);
    else db().prepare("INSERT INTO users(id,name,email,emailVerified,createdAt,updatedAt,role,status,monthlyLimitMicros) VALUES(?,'소유자',?,0,?,?,'owner','active',50000000)").run(id, email, now, now);
    putPassword(id, hashed); db().prepare("DELETE FROM session WHERE userId=?").run(id);
    return owner ? "changed" as const : "created" as const;
  }).immediate();
}

export async function joinWithPassword(req: Request, b: { token: string; email: string; name: string; password: string }): Promise<Response> {
  const peek = peekLink(b.token);
  if (!peek) return fail(403, "링크가 만료됐거나 이미 사용됐습니다.");
  const owner = peek.purpose === "owner_setup" || (peek.user_id && db().prepare("SELECT role FROM users WHERE id=?").pluck().get(peek.user_id) === "owner");
  if (owner) return fail(400, "소유자 계정은 패스키로만 등록할 수 있습니다.");
  const link = claim(b.token);
  if (!link) return fail(403, "링크가 만료됐거나 이미 사용됐습니다.");
  try {
    if (link.purpose === "recovery") {
      const id = link.user_id!, pw = await hashPassword(b.password);
      resetAccess(id); putPassword(id, pw);
      const email = db().prepare("SELECT email FROM users WHERE id=?").pluck().get(id) as string;
      return await auth().api.signInEmail({ body: { email, password: b.password }, headers: req.headers, asResponse: true });
    }
    const r = await auth().api.signUpEmail({ body: { email: b.email.toLowerCase(), name: b.name.normalize("NFC"), password: b.password }, headers: req.headers, returnHeaders: true });
    db().prepare("UPDATE users SET monthlyLimitMicros=? WHERE id=?").run(link.monthly_limit_micros ?? 0, r.response.user.id);
    return Response.json({ ok: true }, { headers: r.headers });
  } catch (e) {
    console.error(JSON.stringify({ at: new Date().toISOString(), level: "warn", event: "join_failed", kind: (e as { body?: { code?: string } }).body?.code ?? (e as Error).name }));
    db().prepare("DELETE FROM users WHERE email=? AND NOT EXISTS (SELECT 1 FROM account WHERE userId=users.id) AND NOT EXISTS (SELECT 1 FROM passkey WHERE userId=users.id)").run(b.email.trim().toLowerCase());
    release(b.token); // 이메일 중복 등으로 실패하면 링크를 다시 쓸 수 있게 둔다.
    return fail(422, "가입하지 못했습니다. 입력한 내용을 확인하세요.");
  }
}
const fail = (status: number, message: string) => Response.json({ code: "join_failed", message }, { status });

export async function readUser(headers: Headers): Promise<User | undefined> {
  const s = await auth().api.getSession({ headers });
  if (!s) return;
  const u = s.user as unknown as User;
  return u.status === "active" ? { id: u.id, name: u.name, email: u.email, role: u.role, status: u.status, monthlyLimitMicros: u.monthlyLimitMicros, sessionId: s.session.id } : undefined;
}

// 브라우저에 여는 인증 경로는 여기 적은 것뿐이다.
const OPEN = new Set(["GET /get-session", "POST /sign-in/email", "POST /sign-out",
  "GET /passkey/generate-register-options", "POST /passkey/verify-registration",
  "GET /passkey/generate-authenticate-options", "POST /passkey/verify-authentication"]);
const WINDOW = 15 * 60_000, MAX = 10;

export async function authHandler(req: Request): Promise<Response> {
  const at = `${req.method} ${new URL(req.url).pathname.replace(/^\/api\/auth/, "")}`;
  if (!OPEN.has(at)) return Response.json({ code: "not_found", message: "찾을 수 없습니다." }, { status: 404 });
  if (at !== "POST /sign-in/email") return auth().handler(req);
  const text = await req.text();
  let email = ""; try { email = String(JSON.parse(text).email ?? "").trim().toLowerCase(); } catch { /* 아래에서 라이브러리가 거부한다 */ }
  const key = `login:${hash(email)}`, now = Date.now();
  // 맞는 비밀번호인지 알기 전에 먼저 센다. 동시에 보내도 횟수를 넘지 못한다.
  const n = db().prepare(`INSERT INTO login_attempts(key,count,reset_at) VALUES(?,1,?) ON CONFLICT(key) DO UPDATE SET
    count=CASE WHEN reset_at<? THEN 1 ELSE count+1 END, reset_at=CASE WHEN reset_at<? THEN excluded.reset_at ELSE reset_at END RETURNING count`).pluck().get(key, now + WINDOW, now, now) as number;
  if (n > MAX) return Response.json({ code: "too_many", message: "시도가 너무 많습니다. 15분 뒤에 다시 하거나 패스키로 로그인하세요." }, { status: 429 });
  const res = await auth().handler(new Request(req.url, { method: "POST", headers: req.headers, body: text }));
  if (res.ok) db().prepare("DELETE FROM login_attempts WHERE key=?").run(key);
  return res.ok ? res : Response.json({ code: "login_failed", message: "이메일이나 비밀번호가 맞지 않습니다." }, { status: 401 });
}
