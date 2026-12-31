import { NextResponse, type NextRequest } from "next/server";

/** 화면마다 새 nonce를 만들어, 원고나 AI 답에 섞인 스크립트가 실행되지 않게 한다. */
export function proxy(req: NextRequest) {
  const nonce = Buffer.from(crypto.randomUUID()).toString("base64"), dev = process.env.NODE_ENV !== "production";
  const csp = [`default-src 'self'`, `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ""}`, `style-src 'self' 'unsafe-inline'`, `img-src 'self' blob: data:`, `font-src 'self'`, `connect-src 'self'${dev ? " ws:" : ""}`, `object-src 'none'`, `base-uri 'none'`, `form-action 'self'`, `frame-ancestors 'none'`].join("; ");
  const headers = new Headers(req.headers); headers.set("x-nonce", nonce); headers.set("content-security-policy", csp);
  const res = NextResponse.next({ request: { headers } }); res.headers.set("content-security-policy", csp);
  // 설정 파일의 헤더는 빌드할 때 굳는다. 도메인은 실행할 때 알 수 있으므로 여기서 정한다.
  if (process.env.APP_ORIGIN?.startsWith("https:")) res.headers.set("strict-transport-security", "max-age=31536000");
  return res;
}
// API는 거치지 않는다. 여기를 지나면 큰 파일 본문이 잘릴 수 있다.
export const config = { matcher: ["/((?!api|_next/static|_next/image|favicon.ico).*)"] };
