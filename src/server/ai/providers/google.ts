import { FinishReason, GoogleGenAI, Modality, ThinkingLevel, type Content, type GroundingMetadata, type Part as GPart } from "@google/genai";
import { bytes, inputBound, parseJson, ProviderError, segmentize, tokens, type Call, type Hooks, type ImageCall, type ImageReply, type Provider, type Reply, type Usage } from "../types.ts";

const LEVEL = { low: ThinkingLevel.LOW, medium: ThinkingLevel.MEDIUM, high: ThinkingLevel.HIGH };
const BLOCKED = new Set<string>([FinishReason.SAFETY, FinishReason.RECITATION, FinishReason.BLOCKLIST, FinishReason.PROHIBITED_CONTENT, FinishReason.SPII, FinishReason.IMAGE_SAFETY, FinishReason.IMAGE_PROHIBITED_CONTENT]);

function cited(text: string, g?: GroundingMetadata): Reply["segments"] {
  const buf = Buffer.from(text), chars = (n: number) => buf.subarray(0, n).toString().length; // 위치가 바이트 단위로 온다
  return segmentize(text, (g?.groundingSupports ?? []).map((s) => ({ from: chars(s.segment?.startIndex ?? 0), to: chars(s.segment?.endIndex ?? 0),
    sources: (s.groundingChunkIndices ?? []).flatMap((i) => { const w = g?.groundingChunks?.[i]?.web; return w?.uri ? [{ url: w.uri, title: w.title ?? w.uri, cited: s.segment?.text ?? "" }] : []; }) })));
}
export function google(opt: { apiKey: string; baseURL?: string }): Provider {
  const ai = new GoogleGenAI({ apiKey: opt.apiKey, httpOptions: { ...(opt.baseURL ? { baseUrl: opt.baseURL } : {}), retryOptions: { attempts: 2 } } });
  return {
    async run(c: Call, h: Hooks): Promise<Reply> {
      const added: Content[] = [{ role: "user", parts: c.parts.map((p) => "text" in p ? { text: p.text } : { inlineData: { data: p.data, mimeType: p.mime } }) }];
      let bound = inputBound(c), text = ""; const segments: Reply["segments"] = [];
      const done = (stop: Reply["stop"]): Reply => ({ stop, text, segments, native: added, json: c.schema ? parseJson(text) : undefined });
      for (let step = 1; ; step++) {
        if (!h.allow(bound)) return done("budget");
        const stream = await ai.models.generateContentStream({ model: c.model, contents: [...(c.history as Content[]), ...added], config: {
          systemInstruction: c.system, maxOutputTokens: c.maxOutput, thinkingConfig: { thinkingLevel: LEVEL[c.effort] }, abortSignal: h.signal,
          ...(c.tools ? { tools: [{ functionDeclarations: c.tools.map((t) => ({ name: t.name, description: t.description, parametersJsonSchema: t.schema })) }] } : c.web ? { tools: [{ googleSearch: {} }] } : {}),
          ...(c.schema ? { responseMimeType: "application/json", responseJsonSchema: c.schema.schema } : {}) } });
        const parts: GPart[] = []; let finish: string | undefined, blocked = false, ground: GroundingMetadata | undefined, u: Usage | undefined, gap = text.length > 0, own = "";
        for await (const e of stream) {
          const k = e.candidates?.[0]; finish = k?.finishReason ?? finish; blocked ||= !!e.promptFeedback?.blockReason; ground = k?.groundingMetadata ?? ground;
          if (e.usageMetadata) { const m = e.usageMetadata, hit = m.cachedContentTokenCount ?? 0; u = { input: (m.promptTokenCount ?? 0) + (m.toolUsePromptTokenCount ?? 0) - hit, cacheRead: hit, cacheWrite: 0, output: (m.candidatesTokenCount ?? 0) + (m.thoughtsTokenCount ?? 0), searches: 0 }; }
          for (const p of k?.content?.parts ?? []) {
            const last = parts.at(-1);
            // 사고 서명이 붙은 조각은 그대로 두고 일반 글만 합친다.
            if (last?.text !== undefined && p.text !== undefined && !last.thoughtSignature && !p.thoughtSignature && !!last.thought === !!p.thought) last.text += p.text; else parts.push({ ...p });
            if (p.text && !p.thought) { if (gap) { text += "\n\n"; h.onText("\n\n"); gap = false; } text += p.text; own += p.text; h.onText(p.text); }
          }
        }
        if (!u) throw new ProviderError("network", "응답이 끝나기 전에 끊겼습니다.");
        u.searches = ground?.webSearchQueries?.length ?? 0; h.usage(u); bound = tokens(u) + 500;
        segments.push(...cited(own, ground));
        if (blocked || (finish && BLOCKED.has(finish))) return done("refusal");
        added.push({ role: "model", parts });
        if (finish === FinishReason.MAX_TOKENS) return done("length");
        const calls = parts.flatMap((p) => (p.functionCall ? [p.functionCall] : []));
        if (!calls.length || !c.exec) { if (finish && finish !== FinishReason.STOP) throw new ProviderError("provider", finish); return done("end"); }
        if (step >= c.maxSteps) return done("length");
        const out: Content = { role: "user", parts: calls.map((f) => ({ functionResponse: { id: f.id, name: f.name, response: { output: c.exec!(f.name!, f.args, step >= c.maxSteps - 1) } } })) };
        added.push(out); bound += bytes(out);
      }
    },
    async image(c: ImageCall, h: Hooks): Promise<ImageReply> {
      if (!h.allow(bytes(c.prompt) + 500 + c.refs.length * 3000)) throw new ProviderError("budget");
      const r = await ai.models.generateContent({ model: c.model, contents: [{ role: "user", parts: [{ text: c.prompt }, ...c.refs.map((f) => ({ inlineData: { data: f.data, mimeType: f.mime } }))] }],
        config: { responseModalities: [Modality.IMAGE], imageConfig: { aspectRatio: c.ratio, imageSize: c.large ? "2K" : "1K" }, abortSignal: h.signal } });
      const m = r.usageMetadata; h.usage({ input: m?.promptTokenCount ?? 0, cacheRead: 0, cacheWrite: 0, output: m?.thoughtsTokenCount ?? 0, imageOutput: m?.candidatesTokenCount ?? 0, searches: 0 });
      const d = r.candidates?.[0]?.content?.parts?.findLast((p) => p.inlineData?.data && !p.thought)?.inlineData?.data;
      return d ? { stop: "end", data: Buffer.from(d, "base64") } : { stop: "refusal" };
    },
  };
}
