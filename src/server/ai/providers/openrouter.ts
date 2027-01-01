import OpenAI, { APIConnectionError, APIError, APIUserAbortError } from "openai";
import { model } from "../catalog.ts";
import { bytes, ProviderError, type ImageCall, type ImageReply, type Hooks, type Provider, type Usage } from "../types.ts";
import { openai } from "./openai.ts";

type Bill = { cost?: number; is_byok?: boolean; cost_details?: { upstream_inference_cost?: number | null } | null; server_tool_use_details?: { web_search_requests?: number } | null };
/** 실제로 청구된 금액(달러). 본인 키를 연결한 모델은 수수료와 원래 회사의 요금을 더한다. */
const billed = (b?: Bill | null): Pick<Usage, "cost"> => (b?.cost === undefined ? {} : { cost: (b.cost + (b.is_byok ? b.cost_details?.upstream_inference_cost ?? 0 : 0)) * 1e6 });
/** 글을 학습에 쓰는 서버와, 등록한 가격보다 비싼 서버로는 보내지 않는다. 같은 모델도 서버마다 가격이 크게 다르다. */
function routing(id: string) {
  const m = model(id);
  return { data_collection: "deny", ...(m ? { max_price: { prompt: Math.max(m.in, m.long?.in ?? 0), completion: Math.max(m.out, m.long?.out ?? 0) } } : {}) };
}
async function guard<T>(f: () => Promise<T>): Promise<T> {
  try { return await f(); } catch (e) {
    if (!(e instanceof APIError) || e instanceof APIConnectionError || e instanceof APIUserAbortError) throw e;
    const meta = (e.error as { metadata?: { reasons?: string[]; limit_source?: string } } | undefined)?.metadata, s = e.status;
    const code = s === undefined ? "provider" : s === 402 || (s === 403 && meta?.limit_source) ? "no_credit" : s === 403 && meta?.reasons ? "refusal" : s === 404 || s === 503 ? "no_route" : undefined;
    throw code ? Object.assign(new ProviderError(code), { status: s }) : e;
  }
}

/** OpenAI와 같은 요청 형식을 받는다. 사이트 이름과 주소를 알리는 선택 헤더는 보내지 않는다. */
export function openrouter(o: { apiKey: string; baseURL?: string }): Provider {
  const opt = { baseURL: "https://openrouter.ai/api/v1", organization: null, project: null, ...o }, client = new OpenAI({ ...opt, maxRetries: 1 });
  const base = openai(opt, {
    body: (c) => ({ provider: { ...routing(c.model), ...(c.schema ? { require_parameters: true } : {}) } }),
    // 모델 회사의 자체 검색은 횟수 제한을 무시할 수 있어, 제한이 지켜지는 검색 엔진을 지정한다.
    web: (max) => ({ type: "openrouter:web_search", parameters: { engine: "exa", max_results: 5, max_uses: max } }),
    usage: (raw) => { const b = raw as Bill | undefined; return { ...billed(b), searches: b?.server_tool_use_details?.web_search_requests ?? 0 }; },
  });
  return {
    run: (c, h) => guard(() => base.run(c, h)),
    image: (c: ImageCall, h: Hooks): Promise<ImageReply> => guard(async () => {
      if (!h.allow(bytes(c.prompt) + 500 + c.refs.length * 3000)) throw new ProviderError("budget");
      const r = await client.post<{ data?: { b64_json?: string }[]; usage?: Bill & { prompt_tokens?: number; completion_tokens?: number } }>("/images", { signal: h.signal, body: {
        model: c.model, prompt: c.prompt, aspect_ratio: c.ratio, resolution: c.large ? "2K" : "1K", response_format: "b64_json", provider: { data_collection: "deny" },
        ...(c.refs.length ? { input_references: c.refs.map((f) => ({ type: "image_url", image_url: { url: `data:${f.mime};base64,${f.data}` } })) } : {}) } });
      h.usage({ input: r.usage?.prompt_tokens ?? 0, cacheRead: 0, cacheWrite: 0, output: 0, imageOutput: r.usage?.completion_tokens ?? 0, searches: 0, ...billed(r.usage) });
      const b = r.data?.[0]?.b64_json;
      return b ? { stop: "end", data: Buffer.from(b, "base64") } : { stop: "refusal" };
    }),
  };
}
