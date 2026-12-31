import Anthropic from "@anthropic-ai/sdk";
import { bytes, inputBound, parseJson, tokens, type Call, type Hooks, type Provider, type Reply, type Segment, type Usage } from "../types.ts";

type Msg = Anthropic.Beta.BetaMessageParam;
type Block = Anthropic.Beta.BetaContentBlock;
type Param = Anthropic.Beta.BetaContentBlockParam;

/** 중간에 대체 모델로 넘어간 답은 앞 모델의 사고와 끝나지 않은 도구 호출을 빼고 돌려보낸다. */
function echo(content: Block[]): Param[] {
  const cut = content.findLastIndex((b) => b.type === "fallback");
  if (cut < 0) return content as Param[];
  const results = new Set(content.flatMap((b) => ("tool_use_id" in b ? [b.tool_use_id] : [])));
  return content.filter((b, i) => i >= cut || b.type === "text" || b.type === "fallback" || "tool_use_id" in b || (b.type === "server_tool_use" && results.has(b.id))) as Param[];
}
function report(m: Anthropic.Beta.BetaMessage, h: Hooks): number {
  const searches = m.usage.server_tool_use?.web_search_requests ?? 0;
  const one = (u: { input_tokens: number; output_tokens: number; cache_read_input_tokens: number | null; cache_creation_input_tokens: number | null }, model: string, s = 0): Usage =>
    ({ model, input: u.input_tokens, output: u.output_tokens, cacheRead: u.cache_read_input_tokens ?? 0, cacheWrite: u.cache_creation_input_tokens ?? 0, searches: s });
  const parts = (m.usage.iterations ?? []).filter((i) => i.type === "message" || i.type === "fallback_message");
  if (parts.length > 1) { parts.forEach((i, n) => h.usage(one(i, i.model ?? m.model, n ? 0 : searches))); return tokens(one(m.usage, m.model)); }
  const u = one(m.usage, m.model, searches); h.usage(u); return tokens(u);
}

export function anthropic(opt: { apiKey: string; baseURL?: string }): Provider {
  const client = new Anthropic({ ...opt, maxRetries: 1 });
  return { async run(c: Call, h: Hooks): Promise<Reply> {
    const added: Msg[] = [{ role: "user", content: c.parts.map((p): Param => "text" in p
      ? { type: "text", text: p.text, ...(p.cache ? { cache_control: { type: "ephemeral" } } : {}) }
      : { type: "image", source: { type: "base64", media_type: p.mime as "image/png", data: p.data } }) }];
    const tools: Anthropic.Beta.BetaToolUnion[] = [
      ...(c.tools ?? []).map((t) => ({ name: t.name, description: t.description, input_schema: t.schema as Anthropic.Beta.BetaTool.InputSchema, eager_input_streaming: true })),
      ...(c.web ? [{ type: "web_search_20260318" as const, name: "web_search" as const, max_uses: c.web, allowed_callers: ["direct" as const] },
        { type: "web_fetch_20260318" as const, name: "web_fetch" as const, max_uses: Math.ceil(c.web / 2), max_content_tokens: 8000, citations: { enabled: true }, allowed_callers: ["direct" as const] }] : []),
    ];
    let bound = inputBound(c), text = "", pauses = 0, retried = false, container: string | undefined; const segments: Segment[] = [];
    const done = (stop: Reply["stop"]): Reply => ({ stop, text, segments, native: added, json: c.schema ? parseJson(text) : undefined });
    for (let step = 1; ; step++) {
      if (!h.allow(bound)) return done("budget");
      let started = text.length > 0;
      const stream = client.beta.messages.stream({
        model: c.model, max_tokens: c.maxOutput, betas: ["server-side-fallback-2026-07-01"], fallbacks: "default",
        system: [{ type: "text", text: c.system, cache_control: { type: "ephemeral" } }], messages: [...(c.history as Msg[]), ...added],
        ...(tools.length ? { tools } : {}), ...(c.tools ? { cache_control: { type: "ephemeral" as const } } : {}), ...(container ? { container } : {}),
        output_config: { effort: c.effort, ...(c.schema ? { format: { type: "json_schema" as const, schema: c.schema.schema as Record<string, unknown> } } : {}) },
      }, { signal: h.signal });
      const before = text;
      stream.on("text", (t) => { if (started) { text += "\n\n"; h.onText("\n\n"); started = false; } text += t; h.onText(t); });
      const m = await stream.finalMessage();
      bound = report(m, h) + 500; container = m.container?.id ?? container;
      if ((m.stop_reason as string) === "schema_enforcement_failed") {
        if (retried) return done("schema");
        retried = true; text = before; bound = inputBound(c); continue;
      }
      for (const b of m.content) if (b.type === "text") segments.push({ text: b.text, sources: (b.citations ?? []).flatMap((x) =>
        x.type === "web_search_result_location" ? [{ url: x.url, title: x.title ?? x.url, cited: x.cited_text }] : []) });
      if (m.stop_reason === "refusal") return done("refusal");
      added.push({ role: "assistant", content: echo(m.content) });
      if (m.stop_reason === "max_tokens" || m.stop_reason === "model_context_window_exceeded") return done("length");
      if (m.stop_reason === "pause_turn") { if (++pauses > 4) return done("length"); continue; }
      const uses = m.content.filter((b) => b.type === "tool_use");
      if (m.stop_reason !== "tool_use" || !uses.length || !c.exec) return done("end");
      if (step >= c.maxSteps) return done("length");
      const results = uses.map((u) => ({ type: "tool_result" as const, tool_use_id: u.id, content: c.exec!(u.name, u.input, step >= c.maxSteps - 1) }));
      added.push({ role: "user", content: results }); bound += bytes(results);
    }
  } };
}
