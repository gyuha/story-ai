import { auth, claimInvite, releaseInvite } from "../../../lib/auth";
import { db } from "../../../lib/db";
export async function POST(req: Request) {
  if (req.headers.get("origin") !== (process.env.APP_ORIGIN ?? "http://localhost:4310")) return new Response(null, { status: 403 });
  const b = await req.json();
  const inv = typeof b.invite === "string" ? claimInvite(b.invite) : undefined;
  if (!inv) return Response.json({ message: "초대 링크를 확인하세요." }, { status: 403 });
  try {
    const r = await auth.api.signUpEmail({ body: { email: b.email, name: b.name, password: b.password }, headers: req.headers, returnHeaders: true });
    db.prepare("UPDATE users SET monthlyLimitMicros=? WHERE id=?").run(inv.cap ?? 0, r.response.user.id);
    return Response.json({ id: r.response.user.id }, { headers: r.headers });
  } catch {
    releaseInvite(b.invite); // 이메일 중복 등으로 실패하면 링크를 다시 쓸 수 있게 둔다
    return Response.json({ message: "가입하지 못했습니다." }, { status: 422 });
  }
}
