import type { ZodType, output } from "zod";
import { db } from "./db.ts";
import { APP_ORIGIN } from "./secrets.ts";

export class HttpError extends Error {
  status: number; code: string; extra?: object;
  constructor(status: number, code: string, message: string, extra?: object) {
    super(message); this.status = status; this.code = code; this.extra = extra;
  }
}
export const notFound = () => new HttpError(404, "not_found", "찾을 수 없습니다.");
export const bad = (message: string, code = "bad_request") => new HttpError(400, code, message);

export type User = { id: string; name: string; email: string; role: "owner" | "member"; status: string; monthlyLimitMicros: number; sessionId: string };
export type Work = { id: string; owner_id: string; title: string; synopsis: string; profile_json: string; archived_at: number | null; deleted_at: number | null; created_at: number; updated_at: number };
export type Ctx<B = undefined> = { req: Request; user: User; work: Work; p: Record<string, string>; q: URLSearchParams; body: B };

type Access = "public" | "user" | "owner";
export type Route = {
  method: string; path: string; access: Access;
  body?: ZodType; raw?: number; trashed?: boolean;
  // 경로마다 본문 형식이 달라 표에서는 넓은 형식으로 둔다. 정의할 때는 route()가 맞는 형식을 준다.
  run: (c: Ctx<never>) => unknown;
};

export const routes: Route[] = [];
type Options<S> = { access?: Access; body?: S; raw?: number; trashed?: boolean };
/** 경로에 `:work`가 있으면 공통 처리에서 소유자를 확인한다. 개별 기능이 빼먹을 수 없다. */
export function route<S extends ZodType = ZodType<undefined>>(method: string, path: string, opt: Options<S>, run: (c: Ctx<output<S>>) => unknown) {
  const r: Route = { method, path, access: opt.access ?? "user", body: opt.body, raw: opt.raw, trashed: opt.trashed, run: run as Route["run"] }, i = routes.findIndex((x) => x.method === method && x.path === path);
  // 개발 서버는 고친 파일만 다시 읽어 같은 경로를 또 등록한다. 옛 코드가 답하지 않도록 바꿔 넣는다.
  if (i < 0) routes.push(r); else routes[i] = r;
}

function match(method: string, path: string) {
  const at = path.split("/").filter(Boolean);
  for (const r of routes) {
    if (r.method !== method) continue;
    const want = r.path.split("/").filter(Boolean);
    if (want.length !== at.length) continue;
    const p: Record<string, string> = {};
    if (want.every((w, i) => w[0] === ":" ? ((p[w.slice(1)] = at[i]), true) : w === at[i])) return { r, p };
  }
}

export type SessionReader = (headers: Headers) => Promise<User | undefined>;

const json = (data: unknown, status = 200) =>
  Response.json(data ?? null, { status, headers: { "cache-control": "no-store" } });

export async function dispatch(req: Request, readUser: SessionReader): Promise<Response> {
  try {
    const url = new URL(req.url);
    const hit = match(req.method, url.pathname.replace(/^\/api/, ""));
    if (!hit) throw notFound();
    const { r, p } = hit;
    if (req.method !== "GET" && req.headers.get("origin") !== APP_ORIGIN) throw new HttpError(403, "bad_origin", "이 사이트에서 보낸 요청이 아닙니다.");
    const c = { req, p, q: url.searchParams } as Ctx<never>;
    if (r.access !== "public") {
      const user = await readUser(req.headers);
      if (!user) throw new HttpError(401, "signed_out", "로그인이 필요합니다.");
      if (r.access === "owner" && user.role !== "owner") throw notFound();
      c.user = user;
      if (p.work) {
        const w = db().prepare("SELECT * FROM works WHERE id=? AND owner_id=?").get(p.work, user.id) as Work | undefined;
        if (!w || (w.deleted_at && !r.trashed)) throw notFound();
        c.work = w;
      }
    }
    if (r.body) {
      const text = await req.text();
      if (text.length > 8_000_000) throw new HttpError(413, "too_large", "내용이 너무 큽니다.");
      let data: unknown;
      try { data = text ? JSON.parse(text) : {}; } catch { throw bad("요청 형식이 올바르지 않습니다."); }
      const v = r.body.safeParse(data);
      if (!v.success) throw new HttpError(400, "invalid", v.error.issues[0]?.message ?? "입력을 확인하세요.", { field: v.error.issues[0]?.path.join(".") });
      c.body = v.data as never;
    }
    if (r.raw && Number(req.headers.get("content-length") ?? 0) > r.raw) throw new HttpError(413, "too_large", `파일은 ${Math.round(r.raw / 1048576)}MB까지 올릴 수 있습니다.`);
    const out = await r.run(c);
    return out instanceof Response ? out : json(out);
  } catch (e) {
    if (e instanceof HttpError) return json({ code: e.code, message: e.message, ...e.extra }, e.status);
    // 원고나 이메일이 로그에 남지 않도록 오류 종류만 적는다.
    const err = e as Error & { code?: string };
    console.error(JSON.stringify({ at: new Date().toISOString(), level: "error", kind: err.name, code: err.code, where: err.stack?.split("\n").slice(1, 4).map((s) => s.trim()) }));
    return json({ code: "server_error", message: "처리하지 못했습니다. 잠시 뒤 다시 시도하세요." }, 500);
  }
}

/** 본문을 읽으면서 크기를 센다. content-length를 속여도 한도를 넘지 못한다. */
export async function readBody(req: Request, max: number): Promise<Buffer> {
  const parts: Uint8Array[] = []; let size = 0;
  for await (const part of (req.body ?? []) as unknown as AsyncIterable<Uint8Array>) {
    size += part.length;
    if (size > max) throw new HttpError(413, "too_large", `파일은 ${Math.round(max / 1048576)}MB까지 올릴 수 있습니다.`);
    parts.push(part);
  }
  return Buffer.concat(parts);
}
export const nfc = (s: string) => s.normalize("NFC");
