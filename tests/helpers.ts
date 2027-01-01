import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";

// 시험 파일마다 따로 도는 프로세스라서 DB도 파일마다 하나씩이다.
export const DIR = fs.mkdtempSync(path.join(os.tmpdir(), "story-test-"));
process.env.DATA_DIR ??= path.join(DIR, "data");
process.env.SECRETS_DIR = path.join(DIR, "secrets");
process.env.AUTH_SECRET = "test-Secret-0123456789-abcdefghijklmnop";
process.env.APP_ORIGIN ??= "http://localhost:4400";
process.env.AI_FAKE ??= "1";
process.on("exit", () => fs.rmSync(DIR, { recursive: true, force: true }));

const dbm = await import("../src/server/db.ts");
// db.ts를 이 파일보다 먼저 불러오면 경로가 실제 data 폴더로 굳는다. 쓰기 전에 멈춘다.
if (!fs.realpathSync(path.dirname(dbm.DATA_DIR)).startsWith(fs.realpathSync(os.tmpdir()))) throw new Error(`시험이 임시 폴더가 아닌 DB를 열려고 합니다: ${dbm.DATA_DIR}`);
await dbm.migrate();
export const { db, newId, setSetting } = dbm;
export const { createLink } = await import("../src/server/auth.ts");
const { handle } = await import("../src/server/api.ts");
export const ORIGIN = process.env.APP_ORIGIN!;

export type Res = { status: number; data: any; headers: Headers; raw: Response };
export async function call(method: string, url: string, body?: unknown, headers: Record<string, string> = {}): Promise<Res> {
  const bin = body instanceof Uint8Array;
  const r = await handle(new Request(`${ORIGIN}/api${url}`, {
    method, headers: { origin: ORIGIN, ...(bin ? {} : { "content-type": "application/json" }), ...headers },
    body: body === undefined ? undefined : bin ? (body as BodyInit) : JSON.stringify(body),
  }));
  const isJson = r.headers.get("content-type")?.includes("json");
  return { status: r.status, headers: r.headers, raw: r, data: isJson ? await r.json() : undefined };
}
export const cookieOf = (r: Res) => r.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
export const PW = "correct-horse-battery";

export async function person(name: string, opt: { limit?: number; owner?: boolean } = {}) {
  const token = createLink("invite", { limit: opt.limit ?? 20_000_000, hours: 1 }).split("#")[1];
  const r = await call("POST", "/join", { token, email: `${name}@example.test`, name, password: PW });
  assert.equal(r.status, 200);
  const cookie = cookieOf(r), id = db().prepare("SELECT id FROM users WHERE email=?").pluck().get(`${name}@example.test`) as string;
  if (opt.owner) db().prepare("UPDATE users SET role='owner' WHERE id=?").run(id);
  const go = async (m: string, u: string, b?: unknown, expect = 200) => {
    const x = await call(m, u, b, { cookie });
    assert.equal(x.status, expect, `${m} ${u} → ${x.status} ${JSON.stringify(x.data)}`);
    return x.data;
  };
  return { id, cookie, name,
    get: (u: string, e?: number) => go("GET", u, undefined, e), post: (u: string, b: unknown = {}, e?: number) => go("POST", u, b, e),
    put: (u: string, b: unknown, e?: number) => go("PUT", u, b, e), patch: (u: string, b: unknown, e?: number) => go("PATCH", u, b, e),
    del: (u: string, e?: number) => go("DELETE", u, undefined, e),
    raw: (m: string, u: string, b?: unknown, h: Record<string, string> = {}) => call(m, u, b, { cookie, ...h }) };
}
export type Person = Awaited<ReturnType<typeof person>>;
export const para = (...lines: string[]) => ({ type: "doc", content: lines.map((t) => (t ? { type: "paragraph", content: [{ type: "text", text: t }] } : { type: "paragraph" })) });
/** 작업자 대신 같은 함수로 대기 중인 AI 작업을 모두 처리한다. */
export async function work() { const { claim, execute } = await import("../src/worker/run.ts"); for (let r = claim(); r; r = claim()) await execute(r); }
export const { fakeScript } = await import("../src/server/ai/providers/fake.ts");
