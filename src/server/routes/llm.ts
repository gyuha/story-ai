import { z } from "zod";
import { db, getSetting, newId } from "../db.ts";
import { bad, HttpError, nfc, notFound, route, type User } from "../http.ts";
import { FAKE, fits, GROUPS, kindOf, models, modelSettings, pick, ready, ref, VENDORS, type Group, type ProviderName } from "../ai/catalog.ts";
import { bind, connection, connections, listed, prefs, savePrefs, usable, type Conn, type Listed } from "../ai/connections.ts";
import { begin, issued, LOCAL, REDIRECT, resume, type Account, type Blob } from "../ai/chatgpt.ts";
import { seal } from "../ai/seal.ts";
import { hasKey, pub } from "./ai.ts";

// 내 AI: 사용자가 자기 키로 제공사를 연결하고, 쓸 모델을 켜고 끈다. 여기서는 키를 잠가 저장만 하고 제공사에 접속하지 않는다.
const groups = Object.keys(GROUPS) as Group[], vendors = (Object.keys(VENDORS) as ProviderName[]).filter((v) => v !== "chatgpt" && v !== "claude-code"), MAX_CONN = 20;
const failure: Record<string, string> = { provider_auth: "제공사가 키를 거부했습니다. 키를 다시 확인하세요.", no_key: "저장한 키를 열 수 없습니다. 키를 다시 입력하세요.", blocked_url: "공개된 https 주소만 연결할 수 있습니다.", network: "주소에 연결하지 못했습니다. 주소와 서버 상태를 확인하세요.", rate_limited: "제공사의 요청 한도에 걸렸습니다. 잠시 뒤 다시 확인하세요.", overloaded: "제공사 서버가 바쁘거나 멈췄습니다. 잠시 뒤 다시 확인하세요.", plan_login: "ChatGPT 로그인이 끝났거나 확인되지 않았습니다. 다시 로그인하세요.", plan_other: "처음 연결한 것과 다른 ChatGPT 계정입니다. 그 계정으로 로그인하거나 새로 연결하세요.", plan_denied: "이 ChatGPT 계정으로는 요금제를 나눠 쓸 수 없습니다. 로그인할 때 사용을 허용했는지, 요금제나 회사 계정의 제한이 있는지 확인하세요.", cli_missing: "이 서버에서 claude 명령을 찾지 못했습니다. 작업자를 돌리는 계정에 Claude Code를 설치하세요. Docker 안에서는 쓸 수 없습니다.", cli_login: "Claude Code가 로그아웃 상태입니다. 작업자를 돌리는 계정으로 서버에 접속해 claude를 실행하고 /login으로 로그인한 뒤 다시 확인하세요.", cli_failed: "Claude Code가 답하지 않았습니다. 서버에서 claude auth status를 실행해 상태를 확인하세요.", no_list: "모델 목록을 받지 못했습니다. 주소를 확인하고, 목록을 주지 않는 서버라면 모델을 직접 추가하세요." };

const own = (user: User, id: string): Conn => { const c = connection(id); if (!c || c.user_id !== user.id) throw notFound(); return c; };
const key = z.string().trim().max(500).regex(/^[\x21-\x7e]*$/, "키에 쓸 수 없는 글자가 있습니다. 다시 복사해 붙여 넣으세요.");
const sealKey = () => { const k = getSetting<string | null>("ai_seal", null); if (!k) throw new HttpError(503, "seal_missing", "서버가 개인 키를 받을 준비가 되지 않았습니다. 소유자가 서버에서 `node scripts/setup.ts`를 실행하고 작업자를 다시 시작해야 합니다."); return k; };
function lock(text: string, c: Parameters<typeof bind>[0]) {
  const k = sealKey(); return text ? { sealed: seal(k, text, bind(c)), hint: text.length >= 12 ? text.slice(-4) : "" } : { sealed: null, hint: "" };
}
/** 작업자가 확인 결과를 쓰는 사이에 켜고 끈 것이 사라지지 않게, 읽고 고치는 일을 한 번에 한다. */
const edit = (user: User, id: string, f: (l: Listed[]) => Listed[]) => db().transaction(() => { const c = own(user, id); db().prepare("UPDATE ai_connections SET models_json=? WHERE id=?").run(JSON.stringify(f(listed(c))), id); }).immediate();

route("GET", "/ai", {}, ({ user }) => {
  const p = prefs(user.id), off = new Set(p.off), pool = usable(user.id), base = modelSettings().defaults, has = ready();
  return { fake: FAKE, chatgpt: LOCAL, sealed: !!getSetting<string | null>("ai_seal", null), owner: user.role === "owner", vendors: vendors.map((id) => ({ id, name: VENDORS[id].name, keys: VENDORS[id].keys ?? null })),
    connections: connections(user.id).map((c) => ({ id: c.id, provider: c.provider, vendor: VENDORS[c.provider].name, name: c.name, url: c.base_url, hasKey: !!c.key_sealed, hint: c.key_hint, ...(({ email = null, plan = null }: { email?: string | null; plan?: string | null }) => ({ email, plan }))(c.account_json ? JSON.parse(c.account_json) : {}), status: c.status, message: c.error_code ? failure[c.error_code] ?? "연결을 확인하지 못했습니다. 잠시 뒤 다시 확인하세요." : null, checkedAt: c.checked_at, models: listed(c) })),
    server: models().filter((m) => has[m.provider as keyof typeof has]).map((m) => ({ id: m.id, name: m.name, kind: m.kind, on: !off.has(m.id) })),
    models: pool.filter(hasKey).map(pub),
    // 고르지 않았을 때 실제로 쓰일 모델도 알려 준다.
    groups: groups.map((g) => { const m = pick(g, [base[g]], pool), set = p.defaults[g]; return { id: g, name: GROUPS[g].name, kind: kindOf(g), own: set && pool.some((x) => ref(x) === set) ? set : "", fallback: m.name, fallbackReady: hasKey(m) && !off.has(m.id) }; }) };
});
route("POST", "/ai/connections", { body: z.object({ provider: z.enum(vendors as [ProviderName, ...ProviderName[]]), name: z.string().trim().max(40).transform(nfc).default(""), url: z.string().trim().max(300).default(""), key: key.default("") }) }, ({ user, body }) => {
  if (connections(user.id).length >= MAX_CONN) throw bad(`연결은 ${MAX_CONN}개까지 만들 수 있습니다.`);
  let url: string | null = null;
  if (body.provider === "compatible") {
    const u = URL.parse(body.url); if (!u || !/^https?:$/.test(u.protocol) || u.username || u.password || u.search || u.hash) throw bad("주소를 https://로 시작하는 형식으로 적어 주세요. 보통 /v1로 끝납니다.");
    if (u.protocol !== "https:" && user.role !== "owner") throw bad("https 주소만 연결할 수 있습니다. 서버 안의 주소는 소유자만 쓸 수 있습니다.");
    url = u.href.replace(/\/+$/, "");
  } else if (!body.key) throw bad("키를 입력하세요.");
  const c = { id: newId(), user_id: user.id, provider: body.provider, base_url: url }, k = lock(body.key, c);
  db().prepare("INSERT INTO ai_connections(id,user_id,provider,name,base_url,key_sealed,key_hint,created_at) VALUES(?,?,?,?,?,?,?,?)").run(c.id, c.user_id, c.provider, body.name || `내 ${VENDORS[c.provider].name}`, url, k.sealed, k.hint, Date.now());
  return { id: c.id };
});
route("PUT", "/ai/connections/:id/key", { body: z.object({ key }) }, ({ user, p, body }) => { const c = own(user, p.id); if (c.provider === "chatgpt" || c.provider === "claude-code") throw notFound(); if (!body.key && c.provider !== "compatible") throw bad("키를 입력하세요."); const k = lock(body.key, c); db().prepare("UPDATE ai_connections SET key_sealed=?, key_hint=?, status='checking', error_code=NULL WHERE id=?").run(k.sealed, k.hint, c.id); });
route("POST", "/ai/connections/:id/check", { body: z.object({}) }, ({ user, p }) => { db().prepare("UPDATE ai_connections SET status='checking', error_code=NULL WHERE id=?").run(own(user, p.id).id); });
// 구독 연결은 OpenAI에서도 로그아웃해야 해서 작업자가 지운다.
route("DELETE", "/ai/connections/:id", {}, ({ user, p }) => { const c = own(user, p.id); db().prepare(c.provider === "chatgpt" ? "UPDATE ai_connections SET status='checking', error_code='leaving' WHERE id=?" : "DELETE FROM ai_connections WHERE id=?").run(c.id); });
// 서버에 로그인된 구독은 소유자 한 사람의 것이라 소유자만 쓴다. 웹은 기록만 하고, 실행은 작업자가 한다.
route("POST", "/ai/claude-code", { access: "owner", body: z.object({}) }, ({ user }) => {
  if (connections(user.id).some((c) => c.provider === "claude-code")) throw bad("이미 연결했습니다."); const id = newId();
  db().prepare("INSERT INTO ai_connections(id,user_id,provider,name,created_at) VALUES(?,?,'claude-code','Claude Code',?)").run(id, user.id, Date.now()); return { id };
});
const local = () => { if (!LOCAL) throw new HttpError(409, "not_local", "ChatGPT 구독은 이 앱을 본인 컴퓨터에서 localhost로 열었을 때만 연결할 수 있습니다."); };
route("POST", "/ai/chatgpt", { body: z.object({ id: z.string().max(60).optional() }) }, ({ user, body }) => {
  local(); sealKey(); const c = body.id ? own(user, body.id) : undefined; if (c && (c.provider !== "chatgpt" || !c.account_json)) throw notFound();
  if (!c && connections(user.id).length >= MAX_CONN) throw bad(`연결은 ${MAX_CONN}개까지 만들 수 있습니다.`);
  const url = begin(user.id, c && { id: c.id, account: JSON.parse(c.account_json!) as Account }); if (!FAKE) return { url };
  return { url: `${REDIRECT}?${new URLSearchParams({ code: "fake", client_id: "oaiapp_fake", state: new URL(url).searchParams.get("state")! })}` };
});
route("POST", "/ai/chatgpt/finish", { body: z.object({ state: z.string().max(500), code: z.string().max(4000).optional(), clientId: z.string().max(200).optional(), error: z.string().max(200).optional() }) }, ({ user, body }) => {
  local(); const s = resume(user.id, body.state); if (!s) throw bad("로그인이 오래됐거나 이 계정에서 시작한 것이 아닙니다. 내 AI에서 다시 시작하세요.");
  if (body.error || !body.code) throw bad(body.error === "access_denied" ? "ChatGPT 요금제 사용을 허용하지 않아 연결하지 않았습니다." : "ChatGPT 로그인을 마치지 못했습니다. 다시 시도하세요.");
  const pending = (c: Parameters<typeof bind>[0]) => lock(JSON.stringify({ code: body.code!, verifier: s.verifier, nonce: s.nonce, redirect: REDIRECT } satisfies Blob), c).sealed;
  if (s.id) {
    const c = own(user, s.id), had = JSON.parse(c.account_json!) as Account; if (body.clientId && body.clientId !== had.clientId) throw bad("다른 계정으로 로그인했습니다. 새로 연결하세요.");
    db().prepare("UPDATE ai_connections SET key_sealed=?, status='checking', error_code=NULL WHERE id=?").run(pending(c), c.id); return { id: c.id, first: false };
  }
  if (!issued(body.clientId)) throw bad("ChatGPT가 등록을 마치지 않았습니다. 다시 시도하세요.");
  const c = { id: newId(), user_id: user.id, provider: "chatgpt" as const, base_url: null };
  db().prepare("INSERT INTO ai_connections(id,user_id,provider,name,key_sealed,account_json,created_at) VALUES(?,?,?,?,?,?,?)").run(c.id, c.user_id, c.provider, "내 ChatGPT", pending(c), JSON.stringify({ clientId: body.clientId } satisfies Account), Date.now());
  return { id: c.id, first: true };
});
route("PUT", "/ai/connections/:id/models", { body: z.object({ id: z.string().max(150), on: z.boolean() }) }, ({ user, p, body }) => edit(user, p.id, (l) => { if (!l.some((m) => m.id === body.id)) throw notFound(); return l.map((m) => (m.id === body.id ? { ...m, on: body.on } : m)); }));
route("POST", "/ai/connections/:id/models", { body: z.object({ id: z.string().trim().min(1, "모델 ID를 입력하세요.").max(150) }) }, ({ user, p, body }) => edit(user, p.id, (l) => {
  if (l.some((m) => m.id === body.id)) throw bad("이미 목록에 있는 모델입니다."); if (l.filter((m) => m.manual).length >= 50) throw bad("직접 추가한 모델은 50개까지 둘 수 있습니다.");
  return [{ id: body.id, name: body.id, kind: "text", on: true, manual: true }, ...l];
}));
route("DELETE", "/ai/connections/:id/models", {}, ({ user, p, q }) => edit(user, p.id, (l) => l.filter((m) => !(m.manual && m.id === q.get("id")))));
route("PUT", "/ai/server-models", { body: z.object({ id: z.string().max(100), on: z.boolean() }) }, ({ user, body }) => { if (!models().some((m) => m.id === body.id)) throw notFound(); const p = prefs(user.id); savePrefs(user.id, { ...p, off: [...p.off.filter((x) => x !== body.id), ...(body.on ? [] : [body.id])] }); });
route("PUT", "/ai/defaults", { body: z.object({ defaults: z.record(z.string().max(40), z.string().max(200)) }) }, ({ user, body }) => {
  const pool = usable(user.id), set = Object.entries(body.defaults).filter(([, v]) => v);
  for (const [g, id] of set) { const m = pool.find((x) => ref(x) === id); if (!groups.includes(g as Group) || !m || !fits(g as Group, m)) throw bad("그 작업에 쓸 수 없는 모델입니다."); }
  savePrefs(user.id, { ...prefs(user.id), defaults: Object.fromEntries(set) });
});
