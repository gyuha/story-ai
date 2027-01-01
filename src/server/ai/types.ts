export type Part = { text: string; cache?: boolean } | { data: string; mime: string };
export type Tool = { name: string; description: string; schema: object };
export type Effort = "low" | "medium" | "high";
export type Call = {
  task: string; model: string; effort: Effort; system: string;
  /** 같은 제공사 형식 그대로의 앞선 대화. 고치지 않고 뒤에만 덧붙인다. */
  history: unknown[]; parts: Part[];
  tools?: Tool[]; exec?: (name: string, input: unknown, last: boolean) => string;
  schema?: { name: string; schema: object }; web?: number;
  maxOutput: number; maxSteps: number;
};
export type Usage = { model?: string; input: number; cacheRead: number; cacheWrite: number; output: number; imageOutput?: number; searches: number;
  /** 제공사가 알려 준 실제 청구액(마이크로달러). 있으면 가격표로 계산하지 않는다. */
  cost?: number };
export type Hooks = {
  signal: AbortSignal; onText: (t: string) => void;
  /** 요청을 보내기 직전에 부른다. 남은 예약액으로 최악의 비용을 감당하지 못하면 false. */
  allow: (inputTokens: number) => boolean;
  usage: (u: Usage) => void;
};
export type Source = { url: string; title: string; cited: string };
export type Segment = { text: string; sources: Source[] };
export type Stop = "end" | "length" | "refusal" | "budget" | "schema";
export type Reply = { stop: Stop; text: string; json?: unknown; segments: Segment[]; native: unknown[] };
export type ImageCall = { model: string; prompt: string; refs: { data: string; mime: string }[]; ratio: string; large: boolean };
export type ImageReply = { stop: "end" | "refusal"; data?: Buffer };
export type Provider = { run: (c: Call, h: Hooks) => Promise<Reply>; image?: (c: ImageCall, h: Hooks) => Promise<ImageReply> };

export const bytes = (s: unknown) => Buffer.byteLength(typeof s === "string" ? s : JSON.stringify(s));
export const IMAGE_TOKENS = 3000;
/** 입력 토큰의 상한. 글은 UTF-8 바이트 수를 넘는 토큰이 될 수 없다. */
export function inputBound(c: Pick<Call, "system" | "history" | "parts" | "tools" | "schema">): number {
  return 2000 + bytes(c.system) + (c.history.length ? bytes(c.history) : 0) + bytes(c.tools ?? "") + bytes(c.schema?.schema ?? "")
    + c.parts.reduce((n, p) => n + ("text" in p ? bytes(p.text) : IMAGE_TOKENS), 0);
}
export const tokens = (u: Usage) => u.input + u.cacheRead + u.cacheWrite + u.output;
export function segmentize(text: string, spans: { from: number; to: number; sources: Source[] }[]): Segment[] {
  const out: Segment[] = []; let at = 0;
  for (const s of spans.filter((x) => x.to > x.from).sort((a, b) => a.from - b.from || a.to - b.to)) {
    if (s.to <= at) { out.at(-1)?.sources.push(...s.sources); continue; }
    if (s.from > at) out.push({ text: text.slice(at, s.from), sources: [] });
    out.push({ text: text.slice(Math.max(at, s.from), s.to), sources: [...s.sources] }); at = s.to;
  }
  if (at < text.length) out.push({ text: text.slice(at), sources: [] });
  return out;
}
export function parseJson(text: string): unknown { try { return JSON.parse(text); } catch { return undefined; } }
export class ProviderError extends Error { code: string; constructor(code: string, message = code) { super(message); this.code = code; } }
