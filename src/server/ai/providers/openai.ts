import OpenAI, { toFile } from "openai";
import type { ResponseInputItem, Response as Res, Tool as OaTool } from "openai/resources/responses/responses";
import { bytes, inputBound, parseJson, ProviderError, segmentize, tokens, type Call, type Hooks, type ImageCall, type ImageReply, type Provider, type Reply, type Usage } from "../types.ts";

/** 같은 형식을 쓰는 중계 서비스가 바꿔 끼우는 부분 */
export type Dialect = { body: (c: Call) => object; web: (max: number) => object; tools?: (list: object[]) => object; usage: (raw: unknown) => Partial<Usage> };
export function openai(opt: { apiKey: string; baseURL?: string; organization?: null; project?: null }, via?: Dialect): Provider {
  const client = new OpenAI({ ...opt, maxRetries: 1 });
  return {
    async run(c: Call, h: Hooks): Promise<Reply> {
      const added: ResponseInputItem[] = [{ role: "user", content: c.parts.map((p) => "text" in p ? { type: "input_text" as const, text: p.text } : { type: "input_image" as const, image_url: `data:${p.mime};base64,${p.data}`, detail: "auto" as const }) }];
      const own = (c.tools ?? []).map((t) => ({ type: "function" as const, name: t.name, description: t.description, parameters: t.schema as Record<string, unknown>, strict: true }));
      const tools: OaTool[] = [...(via?.tools && own.length ? [via.tools(own) as OaTool] : own), ...(c.web ? [(via?.web(c.web) ?? { type: "web_search" }) as OaTool] : [])];
      let bound = inputBound(c), text = ""; const segments: Reply["segments"] = [];
      const done = (stop: Reply["stop"]): Reply => ({ stop, text, segments, native: added, json: c.schema ? parseJson(text) : undefined });
      for (let step = 1; ; step++) {
        if (!h.allow(bound)) return done("budget");
        // 대화 원문을 제공사에 저장하지 않고, 다음 요청에 필요한 사고 정보는 암호화된 채로 돌려받는다.
        const stream = await client.responses.create({ model: c.model, instructions: c.system, input: [...(c.history as ResponseInputItem[]), ...added], store: false, include: ["reasoning.encrypted_content"], stream: true,
          max_output_tokens: c.maxOutput, reasoning: { effort: c.effort }, ...(tools.length ? { tools } : {}), ...(c.web && !via ? { max_tool_calls: c.web } : {}), ...via?.body(c),
          ...(c.schema ? { text: { format: { type: "json_schema" as const, name: c.schema.name, schema: c.schema.schema as Record<string, unknown>, strict: true } } } : {}) }, { signal: h.signal });
        let final: Res | undefined, gap = text.length > 0;
        for await (const e of stream) {
          if (e.type === "response.output_text.delta") { if (gap) { text += "\n\n"; h.onText("\n\n"); gap = false; } text += e.delta; h.onText(e.delta); }
          else if (e.type === "response.completed" || e.type === "response.incomplete" || e.type === "response.failed") final = e.response;
          else if (e.type === "error") throw new ProviderError("provider", e.code ?? "error");
        }
        if (!final) throw new ProviderError("network", "응답이 끝나기 전에 끊겼습니다.");
        const cached = final.usage?.input_tokens_details?.cached_tokens ?? 0;
        const u: Usage = { input: (final.usage?.input_tokens ?? 0) - cached, cacheRead: cached, cacheWrite: 0, output: final.usage?.output_tokens ?? 0, searches: final.output.filter((o) => o.type === "web_search_call" && o.action?.type === "search").length, ...via?.usage(final.usage) };
        h.usage(u); bound = tokens(u) + 500;
        if (/refusal|content_policy/.test((final as { error_type?: string }).error_type ?? "")) return done("refusal");
        if (final.status === "failed") throw new ProviderError("provider", final.error?.code ?? "failed");
        let refused = final.incomplete_details?.reason === "content_filter";
        for (const o of final.output) if (o.type === "message") for (const p of o.content) {
          if (p.type === "refusal") refused = true;
          else segments.push(...segmentize(p.text, p.annotations.flatMap((a) => a.type === "url_citation" && !(a as { uncited?: boolean }).uncited ? [{ from: a.start_index, to: a.end_index, sources: [{ url: a.url, title: a.title || a.url, cited: p.text.slice(a.start_index, a.end_index) }] }] : [])));
        }
        if (refused) return done("refusal");
        added.push(...(final.output as ResponseInputItem[]));
        if (final.status === "incomplete") return done("length");
        const calls = final.output.filter((o) => o.type === "function_call");
        if (!calls.length || !c.exec) return done("end");
        if (step >= c.maxSteps) return done("length");
        for (const f of calls) { const r = { type: "function_call_output" as const, call_id: f.call_id, output: c.exec(f.name, parseJson(f.arguments), step >= c.maxSteps - 1) }; added.push(r); bound += bytes(r); }
      }
    },
    async image(c: ImageCall, h: Hooks): Promise<ImageReply> {
      if (!h.allow(bytes(c.prompt) + 500 + c.refs.length * 3000)) throw new ProviderError("budget");
      const [w, x] = c.ratio.split(":").map(Number), size = (w === x ? "1024x1024" : w > x ? "1536x1024" : "1024x1536") as "1024x1024", common = { model: c.model, prompt: c.prompt, size, quality: c.large ? "high" as const : "medium" as const, output_format: "png" as const };
      const r = c.refs.length
        ? await client.images.edit({ ...common, image: await Promise.all(c.refs.map((f, i) => toFile(Buffer.from(f.data, "base64"), `ref-${i + 1}.${f.mime.split("/")[1]}`, { type: f.mime }))) }, { signal: h.signal })
        : await client.images.generate(common, { signal: h.signal });
      h.usage({ input: r.usage?.input_tokens ?? 0, cacheRead: 0, cacheWrite: 0, output: 0, imageOutput: r.usage?.output_tokens ?? 0, searches: 0 });
      const b = r.data?.[0]?.b64_json;
      return b ? { stop: "end", data: Buffer.from(b, "base64") } : { stop: "refusal" };
    },
  };
}
