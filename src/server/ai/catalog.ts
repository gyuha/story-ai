import { getSetting } from "../db.ts";
import type { Usage } from "./types.ts";

/** 서버 키로도 쓸 수 있고, 전용 코드로 연결하는 제공사 */
export type ServerProvider = "anthropic" | "openai" | "google" | "openrouter";
/** compatible은 사용자가 주소를 적는 OpenAI 호환 서버, chatgpt는 키 대신 구독으로 로그인하는 연결, claude-code는 이 서버에 설치된 프로그램이다. */
export type ProviderName = ServerProvider | "xai" | "mistral" | "deepseek" | "groq" | "compatible" | "chatgpt" | "claude-code";
/** 사용자가 자기 키로 연결할 수 있는 제공사. keys는 키를 만드는 화면이다. */
export const VENDORS: Record<ProviderName, { name: string; url?: string; keys?: string }> = {
  anthropic: { name: "Claude", url: "https://api.anthropic.com/v1", keys: "https://platform.claude.com/settings/keys" }, openai: { name: "OpenAI", url: "https://api.openai.com/v1", keys: "https://platform.openai.com/api-keys" },
  google: { name: "Gemini", url: "https://generativelanguage.googleapis.com/v1beta", keys: "https://aistudio.google.com/apikey" }, openrouter: { name: "OpenRouter", url: "https://openrouter.ai/api/v1", keys: "https://openrouter.ai/settings/keys" },
  xai: { name: "xAI Grok", url: "https://api.x.ai/v1", keys: "https://console.x.ai" }, mistral: { name: "Mistral", url: "https://api.mistral.ai/v1", keys: "https://console.mistral.ai/api-keys" },
  deepseek: { name: "DeepSeek", url: "https://api.deepseek.com", keys: "https://platform.deepseek.com/api_keys" }, groq: { name: "Groq", url: "https://api.groq.com/openai/v1", keys: "https://console.groq.com/keys" },
  compatible: { name: "OpenAI 호환 서버" }, chatgpt: { name: "ChatGPT", url: "https://api.openai.com/v1" }, "claude-code": { name: "Claude Code" },
};
/** 가격 단위는 100만 토큰당 달러 = 토큰당 마이크로달러 */
export type Model = {
  id: string; provider: ProviderName; name: string; kind: "text" | "image";
  in: number; cacheRead: number; cacheWrite: number; out: number; imageOut?: number; search: number;
  long?: { over: number; in: number; cacheRead: number; out: number };
  /** 사용자의 연결로 쓰는 모델에만 있다. sdk는 전용 코드 대신 AI SDK로 부른다는 뜻이고, max는 모델이 한 번에 내는 출력의 상한이다. */
  conn?: string; sdk?: boolean; unpriced?: boolean; max?: number;
};
/** 화면과 설정에서 모델을 가리키는 값. 같은 모델도 서버 키와 내 키를 구분한다. */
export const ref = (m: Model) => (m.conn ? `${m.conn}/${m.id}` : m.id);
// 2027-01-01에 각 제공사의 공식 가격 문서에서 확인했다. 소유자 화면에서 재배포 없이 바꾸거나 더할 수 있다.
const c = (id: string, name: string, i: number, r: number, o: number, long?: Model["long"]): Model => ({ id, provider: "anthropic", name, kind: "text", in: i, cacheRead: r, cacheWrite: i * 1.25, out: o, search: 10_000, long });
// OpenRouter는 같은 모델을 여러 회사의 서버가 나눠 돌린다. 여기 적은 입력·출력 가격보다 비싼 서버는 쓰지 않는다.
const o = (id: string, name: string, i: number, r: number, w: number, out: number): Model => ({ id, provider: "openrouter", name: `${name} (OpenRouter)`, kind: "text", in: i, cacheRead: r, cacheWrite: w, out, search: 7_000 });
const BUILTIN: Model[] = [
  c("claude-opus-5-6", "Claude Opus 5.6", 4, 0.2, 20), c("claude-sonnet-5-6", "Claude Sonnet 5.6", 2, 0.1, 10),
  c("claude-haiku-5-5", "Claude Haiku 5.5", 0.1, 0.01, 0.5, { over: 100_000, in: 0.5, cacheRead: 0.05, out: 2.5 }),
  { id: "gpt-6.2-sol", provider: "openai", name: "GPT-6.2 Sol", kind: "text", in: 2, cacheRead: 0.1, cacheWrite: 2, out: 10, search: 10_000, long: { over: 272_000, in: 4, cacheRead: 0.2, out: 15 } },
  { id: "gpt-6-luna", provider: "openai", name: "GPT-6 Luna", kind: "text", in: 0.1, cacheRead: 0.01, cacheWrite: 0.1, out: 0.5, search: 10_000, long: { over: 272_000, in: 0.2, cacheRead: 0.02, out: 0.75 } },
  { id: "gemini-4-hydrogen", provider: "google", name: "Gemini 4 Hydrogen", kind: "text", in: 1.5, cacheRead: 0.075, cacheWrite: 1.875, out: 7.5, search: 14_000 },
  { id: "gemini-nano-banana-3", provider: "google", name: "Gemini Nano Banana 3", kind: "image", in: 1.5, cacheRead: 1.5, cacheWrite: 1.5, out: 7.5, imageOut: 30, search: 14_000 },
  { id: "gpt-image-2.6-sunburst", provider: "openai", name: "GPT Image 2.6 Sunburst", kind: "image", in: 8, cacheRead: 2, cacheWrite: 8, out: 30, imageOut: 30, search: 10_000 },
  o("anthropic/claude-opus-5.6", "Claude Opus 5.6", 4, 0.2, 5, 20), o("moonshotai/kimi-k3.1-pro", "Kimi K3.1 Pro", 2, 0.2, 2, 10), o("z-ai/glm-5.4", "GLM 5.4", 1.4, 0.26, 1.4, 4.4), o("deepseek/deepseek-v4.1-flash-1214", "DeepSeek V4.1 Flash", 0.3, 0.006, 0.3, 1.2),
  { id: "google/gemini-nano-banana-3", provider: "openrouter", name: "Gemini Nano Banana 3 (OpenRouter)", kind: "image", in: 1.5, cacheRead: 1.5, cacheWrite: 1.5, out: 7.5, imageOut: 30, search: 7_000 },
];
export const GROUPS = {
  write: { name: "초안·이어쓰기", model: "claude-opus-5-6" }, polish: { name: "다듬기·아이디어", model: "claude-opus-5-6" }, chat: { name: "대화", model: "claude-opus-5-6" },
  check: { name: "일관성·독자 검토", model: "claude-opus-5-6" }, tidy: { name: "회차 정리·문체", model: "claude-opus-5-6" }, research: { name: "자료 조사", model: "claude-opus-5-6" },
  image: { name: "이미지", model: "gemini-nano-banana-3" }, compare: { name: "이미지 비교", model: "claude-opus-5-6" },
} as const;
export type Group = keyof typeof GROUPS;
export type ModelSettings = { defaults: Partial<Record<Group, string>>; extra: Model[] };
export const modelSettings = () => getSetting<ModelSettings>("ai_models", { defaults: {}, extra: [] });
export function models(): Model[] { const x = modelSettings().extra, ids = new Set(x.map((m) => m.id)); return [...BUILTIN.filter((m) => !ids.has(m.id)), ...x]; }
export const model = (id: string) => models().find((m) => m.id === id);
export const kindOf = (g: Group) => (g === "image" ? "image" : "text");
/** 웹 검색은 전용 코드로 연결한 모델만 할 수 있다. Claude Code에는 작품을 찾아 읽는 도구도 연결하지 않았다. */
export const fits = (g: Group, m: Model) => m.kind === kindOf(g) && !(g === "research" && m.sdk) && !(m.provider === "claude-code" && (g === "research" || g === "chat"));
/** 원하는 순서대로 찾아 쓸 수 있는 첫 모델을 고르고, 없으면 초기값을 쓴다. */
export function pick(g: Group, want: (string | undefined)[], pool = models()): Model {
  for (const id of want) { const m = id ? pool.find((x) => ref(x) === id) : undefined; if (m && fits(g, m)) return m; }
  return model(GROUPS[g].model)!;
}
export const FAKE = process.env.AI_FAKE === "1";
export const ready = (): Record<ServerProvider, boolean> => FAKE ? { anthropic: true, openai: true, google: true, openrouter: true } : getSetting("providers", { anthropic: false, openai: false, google: false, openrouter: false });

const rates = (m: Model, input: number) => (m.long && input > m.long.over ? { ...m, ...m.long, cacheWrite: m.long.in * 1.25 } : m);
/** 거절 뒤 대체 모델이 답했는데 가격을 모르면 가장 비싼 공개 가격으로 센다. */
export function cost(m: Model, u: Usage): number {
  if (u.cost !== undefined) return Math.ceil(u.cost);
  const known = u.model && u.model !== m.id ? model(u.model) : m, r = rates(known ?? { ...m, in: 10, cacheRead: 1, cacheWrite: 12.5, out: 50 }, u.input + u.cacheRead + u.cacheWrite);
  return Math.ceil(u.input * r.in + u.cacheRead * r.cacheRead + u.cacheWrite * r.cacheWrite + u.output * r.out + (u.imageOutput ?? 0) * (r.imageOut ?? r.out) + u.searches * r.search);
}
export const WEB_TOKENS = 15_000;
export function worst(m: Model, inputTokens: number, maxOutput: number, web = 0): number {
  const all = inputTokens + web * WEB_TOKENS, r = rates(m, all);
  return Math.ceil(all * Math.max(r.in, r.cacheWrite) + maxOutput * r.out + web * m.search);
}
export function worstImage(m: Model, promptBytes: number, refs: number, large: boolean): number {
  return Math.ceil((promptBytes + 500 + refs * 3000) * m.in + 4000 * m.out + (m.provider === "openai" ? 0 : large ? 1680 : 1120) * (m.imageOut ?? m.out));
}
