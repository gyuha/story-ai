import { createAnthropic } from "@ai-sdk/anthropic";
import { createDeepSeek } from "@ai-sdk/deepseek";
import { createGoogle } from "@ai-sdk/google";
import { createGroq } from "@ai-sdk/groq";
import { createMistral } from "@ai-sdk/mistral";
import { createOpenAI } from "@ai-sdk/openai";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { createXai } from "@ai-sdk/xai";
import { APICallError, extractReasoningMiddleware, jsonSchema, Output, RetryError, streamText, tool, wrapLanguageModel, type LanguageModel, type ModelMessage, type ToolResultPart } from "ai";
import { z } from "zod";
import type { ProviderName } from "../catalog.ts";
import { blockedBy } from "../net.ts";
import { bytes, inputBound, parseJson, ProviderError, tokens, type Call, type Hooks, type Provider, type Reply, type Usage } from "../types.ts";

// 경고에 요청 내용이 섞일 수 있어 로그로 내보내지 않는다.
globalThis.AI_SDK_LOG_WARNINGS = false;

export type SdkVendor = Exclude<ProviderName, "openrouter" | "chatgpt" | "claude-code">;
type Opt = { apiKey?: string; baseURL: string; fetch?: typeof fetch };
const MAKE: Record<SdkVendor, (o: Opt, id: string) => LanguageModel> = {
  anthropic: (o, id) => createAnthropic(o)(id), openai: (o, id) => createOpenAI(o)(id), google: (o, id) => createGoogle(o)(id), xai: (o, id) => createXai(o)(id), mistral: (o, id) => createMistral(o)(id), deepseek: (o, id) => createDeepSeek(o)(id), groq: (o, id) => createGroq(o)(id),
  // 생각을 따로 나누지 않고 <think> 안에 섞어 보내는 서버가 있다. 소설 본문에 들어가지 않게 뺀다.
  compatible: (o, id) => wrapLanguageModel({ model: createOpenAICompatible({ ...o, name: "compatible", includeUsage: true, supportsStructuredOutputs: true })(id), middleware: extractReasoningMiddleware({ tagName: "think" }) }),
};
/** 작업자가 이유를 구분할 수 있는 오류로 바꾼다. 받은 오류 본문은 남기지 않는다. */
function plain(e: unknown): unknown {
  const x = RetryError.isInstance(e) ? e.lastError : e; if (blockedBy(x)) return new ProviderError("blocked_url");
  if (!APICallError.isInstance(x)) return x; return x.statusCode && x.statusCode >= 400 ? Object.assign(new Error(x.name), { status: x.statusCode }) : new ProviderError("network");
}
/** 형식을 지키지 않는 모델도 있어, 앞뒤에 붙은 말을 떼고 약속한 모양인지 확인한다. */
function json(text: string, schema: object): unknown { const r = z.fromJSONSchema(schema as Parameters<typeof z.fromJSONSchema>[0]).safeParse(parseJson(text.match(/\{[\s\S]*\}/)?.[0] ?? "")); return r.success ? r.data : undefined; }

/** 전용 코드가 없는 제공사와 모델을 Vercel AI SDK로 부른다. 웹 검색과 이미지는 하지 않는다. */
export function sdk(vendor: SdkVendor, opt: Opt): Provider {
  return { async run(c: Call, h: Hooks): Promise<Reply> {
    const model = MAKE[vendor](opt, c.model), added: ModelMessage[] = [{ role: "user", content: c.parts.map((p) => ("text" in p ? { type: "text" as const, text: p.text } : { type: "file" as const, data: p.data, mediaType: p.mime })) }];
    const tools = c.tools && Object.fromEntries(c.tools.map((t) => [t.name, tool({ description: t.description, inputSchema: jsonSchema(t.schema) })]));
    let bound = inputBound(c), text = "", bare = false;
    const done = (stop: Reply["stop"]): Reply => ({ stop, text, segments: [{ text, sources: [] }], native: added, json: c.schema ? json(text, c.schema.schema) : undefined });
    const ask = async () => {
      const r = streamText({ model, messages: [...(c.history as ModelMessage[]), ...added], maxOutputTokens: c.maxOutput, maxRetries: 1, abortSignal: h.signal, tools, onError: () => {},
        instructions: bare && c.schema ? `${c.system}\n\n아래 JSON Schema에 맞는 JSON 하나만 답한다. 다른 말이나 코드 표시를 붙이지 않는다.\n${JSON.stringify(c.schema.schema)}` : c.system,
        // 사용자가 적은 서버는 사고 조절을 모르는 경우가 많아 보내지 않는다.
        ...(bare || vendor === "compatible" ? {} : { reasoning: c.effort }), ...(c.schema && !bare ? { output: Output.object({ name: c.schema.name, schema: jsonSchema(c.schema.schema) }) } : {}),
        // 대화 원문을 제공사에 저장하지 않는다.
        providerOptions: { openai: { store: false }, xai: { store: false } } });
      const calls: { id: string; name: string; input: unknown }[] = []; let why = "", u: Usage | undefined, gap = text.length > 0;
      for await (const e of r.stream) {
        if (e.type === "text-delta") { if (!e.text) continue; if (gap) { text += "\n\n"; h.onText("\n\n"); gap = false; } text += e.text; h.onText(e.text); }
        else if (e.type === "tool-call") calls.push({ id: e.toolCallId, name: e.toolName, input: e.input });
        else if (e.type === "finish-step") { why = e.finishReason; const n = e.usage, d = n.inputTokenDetails, hit = d.cacheReadTokens ?? 0, wrote = d.cacheWriteTokens ?? 0; u = { input: Math.max(0, (n.inputTokens ?? 0) - hit - wrote), cacheRead: hit, cacheWrite: wrote, output: n.outputTokens ?? 0, searches: 0 }; }
        else if (e.type === "error") throw e.error; else if (e.type === "abort") throw h.signal.reason ?? new ProviderError("network");
      }
      if (!u) throw new ProviderError("network"); return { calls, why, u, messages: (await r.response).messages };
    };
    for (let step = 1; ; step++) {
      if (!h.allow(bound)) return done("budget");
      let r: Awaited<ReturnType<typeof ask>>;
      try { try { r = await ask(); } catch (e) {
        // 형식 지정이나 사고 조절을 받지 않는 모델이면 400으로 거절한다. 그때는 청구되지 않으므로 둘을 빼고 한 번 더 묻는다.
        const s = (plain(e) as { status?: number }).status; if (bare || (!c.schema && vendor === "compatible") || (s !== 400 && s !== 422)) throw e; bare = true; r = await ask();
      } } catch (e) { throw plain(e); }
      h.usage(r.u); bound = tokens(r.u) + 500;
      if (r.why === "content-filter") return done("refusal"); if (r.why === "error") throw new ProviderError("provider");
      added.push(...r.messages);
      if (r.why === "length") return done("length");
      if (!r.calls.length || !c.exec) return done("end");
      if (step >= c.maxSteps) return done("length");
      // 입력을 읽지 못한 호출에는 SDK가 이미 오류 답을 붙여 둔다.
      const answered = new Set(r.messages.flatMap((m) => (m.role === "tool" ? m.content.flatMap((p) => ("toolCallId" in p ? [p.toolCallId] : [])) : [])));
      const content = r.calls.filter((x) => !answered.has(x.id)).map((x): ToolResultPart => ({ type: "tool-result", toolCallId: x.id, toolName: x.name, output: { type: "text", value: c.exec!(x.name, x.input, step >= c.maxSteps - 1) } }));
      if (content.length) added.push({ role: "tool", content }); bound += bytes(content);
    }
  } };
}
