import { createRemoteJWKSet, jwtVerify } from "jose";
import { db } from "../server/db.ts";
import { FAKE } from "../server/ai/catalog.ts";
import { bind, type Conn } from "../server/ai/connections.ts";
import type { Account, Blob } from "../server/ai/chatgpt.ts";
import { publicOf, seal, unseal } from "../server/ai/seal.ts";
import { secret } from "../server/secrets.ts";

const coded = (code: string) => Object.assign(new Error(code), { code });
type Tokens = { access_token: string; refresh_token: string; id_token?: string; expires_in: number; scope?: string };
type Auth = { token: (form: Record<string, string>) => Promise<Tokens>; revoke: (form: Record<string, string>) => Promise<void>; who: (idToken: string, clientId: string, nonce: string) => Promise<{ sub?: string; email?: unknown }> };
export function live(base = "https://auth.openai.com"): Auth {
  const post = (path: string, form: Record<string, string>) => fetch(`${base}/api/accounts/oauth/${path}`, { method: "POST", body: new URLSearchParams(form), redirect: "error", signal: AbortSignal.timeout(20_000) });
  const keys = createRemoteJWKSet(new URL(`${base}/.well-known/jwks.json`));
  return {
    async token(form) {
      const r = await post("token", form), d = (await r.json().catch(() => ({}))) as Tokens; if (r.ok && d.access_token && d.refresh_token) return d;
      // 거절은 다시 로그인해야 풀리고, 장애와 요청 한도는 기다리면 풀린다.
      throw r.status >= 400 && r.status < 500 && r.status !== 429 ? coded("plan_login") : Object.assign(new Error("status"), { status: r.ok ? 502 : r.status });
    },
    async revoke(form) { const r = await post("revoke", form); if (!r.ok) throw Object.assign(new Error("status"), { status: r.status }); },
    async who(idToken, clientId, nonce) { const { payload } = await jwtVerify(idToken, keys, { issuer: "https://auth.openai.com", audience: clientId, algorithms: ["RS256"] }); if (payload.nonce !== nonce || !payload.sub) throw new Error("nonce"); return payload; },
  };
}
const fake: Auth = { token: async () => ({ access_token: "fake", refresh_token: "fake", id_token: "fake", expires_in: 3600, scope: "chatgpt.tokens.use.direct" }), revoke: async () => {}, who: async () => ({ sub: "fake", email: "writer@example.com" }) };
const real = FAKE ? fake : live(), RESOURCE = "https://api.openai.com/v1", MARGIN = 25 * 60_000;

const open = (c: Conn) => { const k = secret("AI_KEY_SECRET"); if (!k || !c.key_sealed) throw coded("no_key"); try { return JSON.parse(unseal(k, c.key_sealed, bind(c))) as Blob; } catch { throw coded("no_key"); } };
const account = (c: Conn) => JSON.parse(c.account_json!) as Account;
type Fresh = { access: string; sealed: string };
async function renew(id: string, via: Auth): Promise<Fresh> {
  const c = db().prepare("SELECT * FROM ai_connections WHERE id=?").get(id) as Conn | undefined; if (!c) throw coded("no_key");
  const b = open(c), me = account(c); if ("access" in b && b.until - Date.now() > MARGIN) return { access: b.access, sealed: c.key_sealed! };
  let t: Tokens, next = me;
  if ("code" in b) {
    t = await via.token({ grant_type: "authorization_code", client_id: me.clientId, code: b.code, code_verifier: b.verifier, redirect_uri: b.redirect, resource: RESOURCE });
    const who = await via.who(t.id_token ?? "", me.clientId, b.nonce).catch(() => { throw coded("plan_login"); });
    if (me.sub && who.sub !== me.sub) throw coded("plan_other"); if (!t.scope?.split(" ").includes("chatgpt.tokens.use.direct")) throw coded("plan_denied");
    next = { ...me, sub: who.sub, ...(typeof who.email === "string" ? { email: who.email.slice(0, 200) } : {}) };
  } else t = await via.token({ grant_type: "refresh_token", client_id: me.clientId, refresh_token: b.refresh, resource: RESOURCE });
  const k = publicOf(secret("AI_KEY_SECRET")!), now: Blob = { access: t.access_token, refresh: t.refresh_token, until: Date.now() + t.expires_in * 1000 };
  const sealed = seal(k, JSON.stringify(now), bind(c));
  // 그 사이 다시 로그인했으면 새 로그인을 덮어쓰지 않는다.
  db().prepare("UPDATE ai_connections SET key_sealed=?, account_json=? WHERE id=? AND key_sealed=?").run(sealed, JSON.stringify(next), id, c.key_sealed);
  return { access: t.access_token, sealed };
}
/** 쓸 수 있는 접근 토큰. 갱신용 토큰은 한 번만 쓸 수 있어, 같은 연결의 갱신은 하나로 묶는다. 20분짜리 작업이 도중에 끊기지 않게 미리 바꾼다. */
const busy = new Map<string, Promise<Fresh>>();
export function token(c: Conn, via = real): Promise<Fresh> {
  const had = busy.get(c.id); if (had) return had;
  const p = renew(c.id, via).finally(() => busy.delete(c.id)); busy.set(c.id, p); return p;
}
/** 로그인을 끝내고 지운다. OpenAI가 확인해 주지 못해도 여기 있는 토큰은 지운다. */
export async function leave(c: Conn, via = real) {
  try { const b = open(c), form = "refresh" in b && { token: b.refresh, token_type_hint: "refresh_token", client_id: account(c).clientId }; if (form) await via.revoke(form).catch(() => via.revoke(form)); }
  catch (e) { console.error(JSON.stringify({ at: new Date().toISOString(), level: "error", event: "chatgpt_revoke", kind: (e as Error).name })); }
  db().prepare("DELETE FROM ai_connections WHERE id=?").run(c.id);
}
