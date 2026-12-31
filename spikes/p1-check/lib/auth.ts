import { betterAuth } from "better-auth";
import { APIError } from "better-auth/api";
import { passkey } from "@better-auth/passkey";
import { createHash, randomUUID } from "node:crypto";
import { db } from "./db";

export const hash = (t: string) => createHash("sha256").update(t).digest("hex");
export const inviteOk = (t: string) =>
  !!db.prepare("SELECT 1 FROM access_links WHERE token_hash=? AND purpose='invite' AND used_at IS NULL AND expires_at>?").get(hash(t), Date.now());
export const claimInvite = (t: string) =>
  db.prepare("UPDATE access_links SET used_at=? WHERE token_hash=? AND purpose='invite' AND used_at IS NULL AND expires_at>? RETURNING monthly_limit_micros AS cap")
    .get(Date.now(), hash(t), Date.now()) as { cap: number | null } | undefined;
export const releaseInvite = (t: string) => db.prepare("UPDATE access_links SET used_at=NULL WHERE token_hash=?").run(hash(t));

const origin = process.env.APP_ORIGIN ?? "http://localhost:4310";
export const auth = betterAuth({
  database: db,
  baseURL: origin,
  trustedOrigins: [origin],
  secret: process.env.AUTH_SECRET ?? "spike-only-secret-spike-only-secret",
  telemetry: { enabled: false },
  emailAndPassword: { enabled: true, minPasswordLength: 12 },
  // 공개 가입 경로를 닫는다. 서버 안에서 부르는 auth.api는 그대로 동작한다.
  disabledPaths: ["/sign-up/email"],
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
          const u = db.prepare("SELECT status FROM users WHERE id=?").get(s.userId) as { status: string } | undefined;
          if (u?.status !== "active") throw new APIError("FORBIDDEN", { message: "사용할 수 없는 계정입니다." });
        },
      },
    },
  },
  plugins: [
    passkey({
      rpID: new URL(origin).hostname, rpName: "웹소설 작업실", origin,
      registration: {
        requireSession: false,
        resolveUser: async ({ context }) => {
          const c = JSON.parse(context || "{}");
          if (!c.invite || !inviteOk(c.invite)) throw new APIError("FORBIDDEN", { message: "초대 링크를 확인하세요." });
          return { id: randomUUID(), name: String(c.email) };
        },
        afterVerification: async ({ ctx, context, user }) => {
          if (!context) return; // 로그인한 사용자의 패스키 추가
          const c = JSON.parse(context);
          const inv = claimInvite(c.invite);
          if (!inv) throw new APIError("FORBIDDEN", { message: "초대 링크를 확인하세요." });
          try {
            const u = await ctx.context.internalAdapter.createUser({
              id: user.id, email: String(c.email).toLowerCase(), name: String(c.name), emailVerified: false,
              role: "member", status: "active", monthlyLimitMicros: inv.cap ?? 0,
            } as never, { method: "passkey" } as never);
            return { userId: u.id };
          } catch (e) { releaseInvite(c.invite); throw e; }
        },
      },
    }),
  ],
});
