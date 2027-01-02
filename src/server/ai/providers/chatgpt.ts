import { APIConnectionError, APIError } from "openai";
import { ProviderError, type Provider } from "../types.ts";
import { openai } from "./openai.ts";

const CODES: Record<string, string> = { subscription_sharing_usage_limit_exceeded: "plan_limit", subscription_sharing_user_not_eligible: "plan_denied", subscription_sharing_usage_unavailable: "overloaded", subscription_sharing_user_unavailable: "overloaded", subscription_sharing_unsupported_capability: "provider_rejected" };
/** ChatGPT 구독. 요청 형식은 OpenAI와 같지만 출력 상한과 검색 횟수 제한을 받지 않고, 도구는 묶어서 보내야 한다. */
export function chatgpt(o: { apiKey: string; baseURL?: string }): Provider {
  const base = openai({ baseURL: "https://api.openai.com/v1", organization: null, project: null, ...o }, {
    body: () => ({ max_output_tokens: undefined }), web: () => ({ type: "web_search" }), usage: () => ({}),
    tools: (list) => ({ type: "namespace", name: "work", description: "작품의 회차와 설정을 찾아 읽고 제안하는 도구", tools: list }),
  });
  return { run: (c, h) => base.run(c, h).catch((e) => {
    // 한도 오류는 답을 받기 시작한 뒤에도 올 수 있다. 그때는 상태 번호 없이 이름만 온다.
    const s = e instanceof APIError && !(e instanceof APIConnectionError) ? e.status : undefined, code = CODES[(e instanceof APIError ? e.code : (e as Error).message) ?? ""] ?? (s === 403 ? "plan_denied" : s === 401 ? "plan_login" : undefined);
    throw code ? Object.assign(new ProviderError(code), { status: s }) : e;
  }) };
}
