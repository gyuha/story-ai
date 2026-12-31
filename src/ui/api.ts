export class ApiError extends Error {
  status: number; code: string; data: any;
  constructor(status: number, code: string, message: string, data?: unknown) { super(message); this.status = status; this.code = code; this.data = data; }
}
type Opt = { signal?: AbortSignal; stay?: boolean; file?: Blob };
export async function api<T = any>(method: string, path: string, body?: unknown, opt: Opt = {}): Promise<T> {
  let r: Response;
  try { r = await fetch(`/api${path}`, { method, signal: opt.signal, headers: opt.file || body === undefined ? undefined : { "content-type": "application/json" }, body: opt.file ?? (body === undefined ? undefined : JSON.stringify(body)) }); }
  catch (e) { if ((e as Error).name === "AbortError") throw e; throw new ApiError(0, "offline", "서버에 연결할 수 없습니다. 인터넷 연결을 확인하세요."); }
  const data = r.headers.get("content-type")?.includes("json") ? await r.json().catch(() => null) : null;
  if (r.ok) return data as T;
  if (r.status === 401 && !opt.stay) location.assign(`/login?next=${encodeURIComponent(location.pathname)}`);
  // 터널이나 서버가 잠시 내려가면 JSON이 아닌 5xx가 온다. 연결이 끊긴 것과 같이 다룬다.
  if (r.status >= 502 && !data) throw new ApiError(0, "offline", "서버가 응답하지 않습니다. 잠시 뒤 다시 시도하세요.");
  throw new ApiError(r.status, data?.code ?? "error", data?.message ?? "처리하지 못했습니다. 잠시 뒤 다시 시도하세요.", data);
}
export const get = <T = any>(p: string, o?: Opt) => api<T>("GET", p, undefined, o);
export const post = <T = any>(p: string, b: unknown = {}, o?: Opt) => api<T>("POST", p, b, o);
export const put = <T = any>(p: string, b: unknown) => api<T>("PUT", p, b);
export const patch = <T = any>(p: string, b: unknown) => api<T>("PATCH", p, b);
export const del = <T = any>(p: string) => api<T>("DELETE", p);

export const usd = (micros: number) => { const d = micros / 1e6; return `$${d === 0 ? "0" : d < 0.01 ? "0.01 미만" : d.toFixed(2)}`; };
export const num = (n: number) => n.toLocaleString("ko-KR");
const fmt = new Intl.DateTimeFormat("ko-KR", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Seoul" });
export const when = (t: number | string | null | undefined) => (t ? fmt.format(new Date(t)) : "없음");
export function ago(t: number) {
  const m = Math.floor((Date.now() - t) / 60_000);
  return m < 1 ? "방금" : m < 60 ? `${m}분 전` : m < 1440 ? `${Math.floor(m / 60)}시간 전` : m < 43_200 ? `${Math.floor(m / 1440)}일 전` : when(t);
}
export const pic = (work: string, id: string, w: number) => `/api/works/${work}/files/${id}?w=${w}`;
/** 받침에 맞는 조사를 고른다. */
export const josa = (w: string, a: string, b: string) => { const c = w.charCodeAt(w.length - 1); return w + (c >= 0xac00 && c <= 0xd7a3 && (c - 0xac00) % 28 ? a : b); };
