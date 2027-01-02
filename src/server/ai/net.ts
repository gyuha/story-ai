import { lookup } from "node:dns";
import { BlockList, isIP } from "node:net";
import { Agent, fetch as send } from "undici";
import { ProviderError } from "./types.ts";

const closed = new BlockList(), open6 = new BlockList();
for (const [a, n] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 3]] as const) closed.addSubnet(a, n, "ipv4");
// IPv6는 공개 주소 대역만 열고, 그 안에서 IPv4를 감싸는 대역은 닫는다.
open6.addSubnet("2000::", 3, "ipv6"); for (const [a, n] of [["2001::", 23], ["2001:db8::", 32], ["2002::", 16]] as const) closed.addSubnet(a, n, "ipv6");
export const isPublic = (ip: string) => (isIP(ip) === 4 ? !closed.check(ip) : isIP(ip) === 6 && open6.check(ip, "ipv6") && !closed.check(ip, "ipv6"));

const blocked = () => new ProviderError("blocked_url");
// 이름을 확인한 뒤 주소가 바뀌지 않도록, 실제로 연결하는 순간의 주소를 검사한다.
const agent = new Agent({ connect: { lookup: (host, o, done) => lookup(host, { ...o, all: true }, (e, list) => {
  if (e) return done(e, "", 0); if (!list.length || list.some((x) => !isPublic(x.address))) return done(blocked(), "", 0);
  if (o.all) (done as unknown as (e: null, l: typeof list) => void)(null, list); else done(null, list[0].address, list[0].family);
}) } });
/** 사용자가 적은 주소로 보내는 요청. 소유자가 아니면 공개된 https 주소만 연다. 다른 곳으로 넘기는 응답은 따르지 않는다. */
export const guarded = (owner: boolean) => (async (url: string | URL | Request, init?: RequestInit) => {
  const u = new URL(url instanceof Request ? url.url : url), host = u.hostname.replace(/^\[|\]$/g, "");
  if (!owner && (u.protocol !== "https:" || (isIP(host) && !isPublic(host)))) throw blocked();
  return send(u, { ...(init as object), redirect: "error", ...(owner ? {} : { dispatcher: agent }) });
}) as unknown as typeof fetch;
/** 감싼 오류 속에서 주소를 막은 오류를 찾는다. */
export function blockedBy(e: unknown): boolean { for (let x = e as { code?: string; cause?: unknown } | undefined, n = 0; x && n < 6; x = x.cause as typeof x, n++) if (x.code === "blocked_url") return true; return false; }
