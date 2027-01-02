import { db } from "../server/db.ts";
import { FAKE, models, VENDORS, type ProviderName } from "../server/ai/catalog.ts";
import { bind, connection, listed, type Conn, type Listed } from "../server/ai/connections.ts";
import { blockedBy, guarded } from "../server/ai/net.ts";
import { unseal } from "../server/ai/seal.ts";
import { secret } from "../server/secrets.ts";
import { whoami } from "../server/ai/providers/claude-code.ts";
import { leave, token } from "./chatgpt.ts";

const coded = (code: string) => Object.assign(new Error(code), { code });
type Opened = { apiKey?: string; baseURL: string; fetch?: typeof fetch };
/** 연결을 열어 키, 주소, 보낼 방법을 준다. 키는 여기서만 풀고 어디에도 남기지 않는다. */
export async function unlock(c: Conn): Promise<Opened> {
  if (c.provider === "chatgpt") { const t = await token(c); c.key_sealed = t.sealed; return { apiKey: t.access, baseURL: VENDORS.chatgpt.url! }; }
  let apiKey: string | undefined;
  if (c.key_sealed) { const k = secret("AI_KEY_SECRET"); if (!k) throw coded("no_key"); try { apiKey = unseal(k, c.key_sealed, bind(c)); } catch { throw coded("no_key"); } }
  if (c.provider !== "compatible") return { apiKey, baseURL: VENDORS[c.provider].url! };
  return { apiKey, baseURL: c.base_url!, fetch: guarded(db().prepare("SELECT role FROM users WHERE id=?").pluck().get(c.user_id) === "owner") };
}

type Row = { slug?: string; visibility?: string; id?: string; name?: string; display_name?: string; displayName?: string; supportedGenerationMethods?: string[]; capabilities?: { completion_chat?: boolean }; architecture?: { output_modalities?: string[] }; pricing?: { prompt?: string; completion?: string }; max_completion_tokens?: number; top_provider?: { max_completion_tokens?: number | null }; outputTokenLimit?: number; max_tokens?: number };
const OTHER = /(^|[-_/.: ])(embed\w*|moderation|tts|whisper|transcri\w+|speech|audio|realtime|live|rerank\w*|dall-e|sora|veo|imagen|imagine|image|video|ocr|batch)([-_/.: ]|$)/i, MAX_BODY = 10_000_000;
/** 제공사마다 다른 모델 목록을 같은 모양으로 바꾼다. 글과 이미지를 만들지 않는 모델은 뺀다. */
export function read(p: ProviderName, rows: Row[]): Omit<Listed, "on">[] {
  const seen = new Set<string>();
  return rows.flatMap((r) => {
    const id = String((p === "google" ? r.name?.replace(/^models\//, "") : p === "chatgpt" ? r.slug : r.id) ?? "").trim(); if (!id || (p === "chatgpt" && r.visibility !== "list") || id.length > 150 || seen.has(id)) return []; seen.add(id);
    const made = r.architecture?.output_modalities, draws = p === "openrouter" ? !!made?.includes("image") && !/^openrouter\//.test(id) : p === "google" || p === "openai" ? /image|banana/i.test(id) && !/^imagen/i.test(id) : false;
    if (id.endsWith(":batch") || (!draws && OTHER.test(id)) || (made && !made.includes("text") && !draws) || r.capabilities?.completion_chat === false || (r.supportedGenerationMethods && !r.supportedGenerationMethods.includes("generateContent"))) return [];
    const price = (v?: string) => { const n = Number(v) * 1e6; return v !== undefined && n >= 0 ? Number(n.toFixed(6)) : undefined; }, i = price(r.pricing?.prompt), o = price(r.pricing?.completion), max = [r.max_completion_tokens, r.top_provider?.max_completion_tokens, r.outputTokenLimit, r.max_tokens].find((n) => typeof n === "number" && n > 0);
    return [{ id, name: String(r.display_name ?? r.displayName ?? (p === "openrouter" ? r.name : undefined) ?? id).slice(0, 100), kind: draws ? "image" as const : "text" as const, ...(i !== undefined && o !== undefined ? { in: i, out: o } : {}), ...(max ? { max } : {}) }];
  }).slice(0, 2000);
}
async function get(url: string, headers: Record<string, string>, send: typeof fetch): Promise<unknown> {
  const r = await send(url, { headers, signal: AbortSignal.timeout(20_000) }), parts: Uint8Array[] = []; let size = 0;
  if (!r.ok) { await r.body?.cancel(); throw Object.assign(new Error("status"), { status: r.status }); }
  for await (const b of (r.body ?? []) as unknown as AsyncIterable<Uint8Array>) { if ((size += b.length) > MAX_BODY) throw coded("no_list"); parts.push(b); }
  try { return JSON.parse(Buffer.concat(parts).toString()); } catch { throw coded("no_list"); }
}
export async function list(p: ProviderName, o: Opened): Promise<Omit<Listed, "on">[]> {
  const send = o.fetch ?? fetch, key = o.apiKey, headers: Record<string, string> = !key ? {} : p === "anthropic" ? { "x-api-key": key, "anthropic-version": "2023-06-01" } : p === "google" ? { "x-goog-api-key": key } : { authorization: `Bearer ${key}` };
  // OpenRouter의 모델 목록은 키 없이도 열려서, 키가 맞는지는 따로 묻는다.
  if (p === "openrouter") await get(`${o.baseURL}/key`, headers, send);
  const d = (await get(`${o.baseURL}/models${p === "anthropic" ? "?limit=1000" : p === "google" ? "?pageSize=1000" : ""}`, headers, send)) as { data?: unknown; models?: unknown } | null, rows = d?.data ?? d?.models;
  if (!Array.isArray(rows)) throw coded("no_list"); return read(p, rows as Row[]);
}
function codeOf(e: unknown, p: ProviderName): string {
  const { status: s, code } = e as { status?: number; code?: unknown };
  // Gemini는 잘못된 키에 401이 아니라 400을 준다.
  if (blockedBy(e)) return "blocked_url"; if (typeof code === "string" && ["no_key", "no_list", "plan_login", "plan_other", "plan_denied", "cli_missing", "cli_login"].includes(code)) return code; if (p === "claude-code") return "cli_failed"; if (p === "chatgpt" && (s === 401 || s === 403)) return s === 401 ? "plan_login" : "plan_denied"; if (s === 401 || s === 403 || (s === 400 && p === "google")) return "provider_auth"; if (s === 429) return "rate_limited"; return s === undefined ? "network" : s >= 500 ? "overloaded" : "no_list";
}
const FAKE_LIST: Omit<Listed, "on">[] = [{ id: "test-writer", name: "시험 작가", kind: "text" }, { id: "test-small", name: "시험 소형", kind: "text", in: 1, out: 2 }];
/** Claude Code는 모델 목록을 주지 않아 이 앱이 아는 Claude 모델을 쓴다. */
async function local(c: Conn): Promise<Omit<Listed, "on">[]> {
  const me = FAKE ? { email: "writer@example.com", plan: "max" } : await whoami(); db().prepare("UPDATE ai_connections SET account_json=? WHERE id=?").run(JSON.stringify(me), c.id);
  return models().filter((m) => m.provider === "anthropic" && m.kind === "text").map((m) => ({ id: m.id, name: m.name, kind: "text" }));
}
/** 확인을 기다리는 연결 하나의 키를 시험하고 모델 목록을 받아 둔다. 없으면 false. */
export async function check(fetchList = FAKE ? async (_: ProviderName, o: { apiKey?: string }) => { if (o.apiKey?.startsWith("bad")) throw Object.assign(new Error("status"), { status: 401 }); return FAKE_LIST; } : list): Promise<boolean> {
  const c = db().prepare("SELECT * FROM ai_connections WHERE status='checking' ORDER BY created_at LIMIT 1").get() as Conn | undefined; if (!c) return false; if (c.error_code === "leaving") { await leave(c); return true; }
  let got: Omit<Listed, "on">[] | undefined, code: string | null = null; try { got = c.provider === "claude-code" ? await local(c) : await fetchList(c.provider, await unlock(c)); } catch (e) { code = codeOf(e, c.provider); }
  db().transaction(() => {
    // 확인하는 동안 키를 바꿨으면 이 결과는 버리고 다시 확인한다.
    const now = connection(c.id); if (!now || now.key_sealed !== c.key_sealed) return;
    const old = listed(now), was = new Map(old.map((m) => [m.id, m])), first = !old.some((m) => !m.manual), known = new Set(models().filter((m) => m.provider === c.provider).map((m) => m.id));
    // 처음 연결하면 이 앱이 시험한 모델만 켠다. 다시 확인할 때는 사용자가 켜고 끈 것을 지킨다.
    const next = got && [...old.filter((m) => m.manual && !got.some((x) => x.id === m.id)), ...got.map((m): Listed => ({ ...m, on: was.get(m.id)?.on ?? (first && (known.has(m.id) || c.provider === "chatgpt" || c.provider === "claude-code")) }))];
    db().prepare("UPDATE ai_connections SET status=?, error_code=?, models_json=?, checked_at=? WHERE id=?").run(code ? "failed" : "ok", code, JSON.stringify(next ?? old), Date.now(), c.id);
  }).immediate();
  return true;
}
