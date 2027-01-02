import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { makeSealKey } from "../../src/server/ai/seal.ts";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright";

// 시험 파일마다 빈 폴더, 웹 서버, 작업자를 따로 띄운다. AI와 이미지는 시험용 제공사가 답한다.
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), "story-e2e-"));
// 동시에 도는 다른 시험 파일과 겹치지 않게 프로세스 번호로 고르고, 비어 있는지 확인한다.
const free = (p: number) => new Promise<boolean>((r) => { const s = net.createServer().once("error", () => r(false)).listen(p, () => s.close(() => r(true))); });
let port = 20_000 + (process.pid % 2000) * 10; while (!(await free(port))) port++;
export const ORIGIN = `http://localhost:${port}`, PW = "correct-horse-battery";
Object.assign(process.env, { DATA_DIR: path.join(DIR, "data"), SECRETS_DIR: path.join(DIR, "secrets"), AUTH_SECRET: "test-Secret-0123456789-abcdefghijklmnop", AI_KEY_SECRET: makeSealKey(), APP_ORIGIN: ORIGIN, AI_FAKE: "1", AI_FAKE_OK: "1" });
const dbm = await import("../../src/server/db.ts"); if (!dbm.DATA_DIR.startsWith(DIR)) throw new Error(`시험이 임시 폴더가 아닌 DB를 열려고 합니다: ${dbm.DATA_DIR}`); await dbm.migrate();
export const { db } = dbm;
const { createLink } = await import("../../src/server/auth.ts");
export const link = (purpose: "invite" | "owner_setup" = "invite") => createLink(purpose, { limit: 20_000_000, hours: 1 });

const env = { ...process.env, NODE_ENV: "production" as const }, kids: ChildProcess[] = [], logs: string[] = [];
const run = (args: string[]) => { const c = spawn("node", args, { env, stdio: ["ignore", "pipe", "pipe"] }); kids.push(c); for (const s of [c.stdout!, c.stderr!]) s.on("data", (d: Buffer) => logs.push(d.toString())); return c; };
export const startWeb = async () => { const c = run(["node_modules/next/dist/bin/next", "start", "-p", String(port)]); for (let i = 0; ; i++) { if (c.exitCode !== null) throw new Error(`서버가 꺼짐\n${logs.join("")}`); try { if ((await fetch(`${ORIGIN}/login`)).ok) return c; } catch { /* 아직 뜨는 중 */ } if (i > 150) throw new Error(`서버가 뜨지 않음\n${logs.join("")}`); await new Promise((r) => setTimeout(r, 200)); } };
export let web = await startWeb(); run(["src/worker/main.ts"]);
export const restartWeb = async () => { await startWeb().then((c) => { web = c; }); };
export const browser: Browser = await chromium.launch();
export const errors: string[] = [];
export async function close() { await browser.close(); for (const k of kids) k.kill("SIGKILL"); dbm.closeDb(); fs.rmSync(DIR, { recursive: true, force: true }); }

export async function page(ctx: BrowserContext): Promise<Page> {
  const p = await ctx.newPage(); p.setDefaultTimeout(15_000);
  p.on("pageerror", (e) => errors.push(`${p.url()} ${e.message}`)); p.on("console", (m) => { if (m.type() === "error" && !/status of (4\d\d|503)|ERR_INTERNET_DISCONNECTED|ERR_CONNECTION/.test(m.text()) && !(web.killed && m.text().includes("ERR_INCOMPLETE_CHUNKED_ENCODING"))) errors.push(`${p.url()} ${m.text()}`); });
  p.on("dialog", (d) => void d.accept()); return p;
}
/** 비밀번호로 가입한 사람. 화면이 아니라 API로 준비할 때 쓴다. */
export async function person(name: string, viewport = { width: 1440, height: 900 }) {
  const ctx = await browser.newContext({ viewport, locale: "ko-KR", permissions: ["clipboard-read", "clipboard-write"], acceptDownloads: true }), url = link(), token = url.split("#")[1];
  const call = async (m: string, u: string, data?: unknown) => { const r = await ctx.request.fetch(`${ORIGIN}/api${u}`, { method: m, headers: { origin: ORIGIN, "content-type": "application/json" }, ...(data === undefined ? {} : { data: JSON.stringify(data) }) }); if (!r.ok()) throw new Error(`${m} ${u} → ${r.status()} ${await r.text()}`); return r.headers()["content-type"]?.includes("json") ? r.json() : undefined; };
  await call("POST", "/join", { token, email: `${name}@example.test`, name, password: PW });
  const p = await page(ctx);
  return { ctx, p, name, get: (u: string) => call("GET", u), post: (u: string, b: unknown = {}) => call("POST", u, b), put: (u: string, b: unknown) => call("PUT", u, b), patch: (u: string, b: unknown) => call("PATCH", u, b) };
}
export const para = (...lines: string[]) => ({ type: "doc", content: lines.map((t) => (t ? { type: "paragraph", content: [{ type: "text", text: t }] } : { type: "paragraph" })) });
export const bodyOf = (id: string) => db().prepare("SELECT content_text FROM episodes WHERE id=?").pluck().get(id) as string;
export async function until<T>(f: () => T | Promise<T>, ms = 15_000, what = "조건"): Promise<NonNullable<T>> { const end = Date.now() + ms; for (;;) { const v = await f(); if (v) return v as NonNullable<T>; if (Date.now() > end) throw new Error(`${what}이(가) ${ms}ms 안에 이루어지지 않음`); await new Promise((r) => setTimeout(r, 50)); } }
export const passkey = async (p: Page) => { const c = await p.context().newCDPSession(p); await c.send("WebAuthn.enable"); await c.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true } }); };
