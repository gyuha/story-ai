import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { getSetting, setSetting } from "../db.ts";
import { APP_ORIGIN, secret } from "../secrets.ts";

// ChatGPT 구독으로 로그인. 2027-01-02에 확인한 OpenAI 문서를 따른다: developers.openai.com/siwc/token-sharing-open-source
// 웹은 로그인 주소를 만들고 돌아온 코드를 잠가 두기만 한다. 토큰으로 바꾸는 일은 작업자가 한다.
const AUTHORIZE = "https://auth.openai.com/api/accounts/authorize", NEW = "dynamic_agent_client", TTL = 15 * 60_000;
const SCOPE = "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct";
/** 구독으로 연결한 계정. 비밀이 아닌 것만 담는다. */
export type Account = { clientId: string; email?: string; sub?: string };
/** 로그인을 막 마친 연결은 code를, 작업자가 바꾼 뒤에는 토큰을 담는다. */
export type Blob = { code: string; verifier: string; nonce: string; redirect: string } | { access: string; refresh: string; until: number };

const at = new URL(APP_ORIGIN);
/** OpenAI는 이 로그인을 사용자의 컴퓨터에서 도는 앱에만 열어 둔다. 공개 주소로 올린 앱은 따로 승인받아야 한다. */
export const LOCAL = ["localhost", "127.0.0.1"].includes(at.hostname) && at.protocol === "http:";
/** localhost가 아니라 127.0.0.1이어야 받아 준다. 경로는 처음 등록한 그대로 두어야 한다. */
export const REDIRECT = `http://127.0.0.1:${at.port || 80}/ai/connected`;

const mac = (what: string, text: string) => createHmac("sha256", secret("AUTH_SECRET")!).update(`chatgpt|${what}|${text}`).digest("base64url");
// 로그인을 기다리는 동안 아무것도 저장하지 않도록, 확인할 값을 모두 state에서 다시 계산한다.
const derive = (state: string) => ({ verifier: mac("verifier", state), nonce: mac("nonce", state) });
/** 로그인 화면 주소. again을 주면 이미 등록한 계정으로 다시 로그인한다. */
export function begin(userId: string, again?: { id: string; account: Account }): string {
  const head = [randomBytes(16).toString("base64url"), Date.now() + TTL, again?.id ?? ""].join("."), state = `${head}.${mac("state", `${userId}|${head}`)}`, { verifier, nonce } = derive(state);
  let host = getSetting<string | null>("chatgpt_host", null); if (!host) setSetting("chatgpt_host", host = `urn:uuid:${randomUUID()}`);
  return `${AUTHORIZE}?${new URLSearchParams({ client_id: again?.account.clientId ?? NEW, ...(again ? (again.account.email ? { login_hint: again.account.email } : {}) : { agent_name_hint: "웹소설 작업실" }), ext_agent_host_id: host,
    response_type: "code", redirect_uri: REDIRECT, scope: SCOPE, resource: "https://api.openai.com/v1", state, nonce, code_challenge_method: "S256", code_challenge: createHash("sha256").update(verifier).digest("base64url") })}`;
}
/** 이 사용자가 시작한 로그인인지 확인한다. 아니거나 오래됐으면 undefined. */
export function resume(userId: string, state: string): { id: string; verifier: string; nonce: string } | undefined {
  const i = state.lastIndexOf("."), head = state.slice(0, i), got = Buffer.from(state.slice(i + 1)), want = Buffer.from(mac("state", `${userId}|${head}`)), [, until, id] = head.split(".");
  return got.length === want.length && timingSafeEqual(got, want) && Number(until) > Date.now() ? { id, ...derive(state) } : undefined;
}
/** 새로 등록하면 받는 번호. 등록용 이름을 그대로 돌려받으면 등록이 끝나지 않은 것이다. */
export const issued = (id: string | undefined): id is string => !!id && id !== NEW && /^[\w.-]{4,200}$/.test(id);
