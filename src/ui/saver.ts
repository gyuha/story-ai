import { cleanDoc, type Doc } from "../shared/doc.ts";
import { ApiError } from "./api.ts";

export type SaveState = "saved" | "dirty" | "saving" | "offline" | "conflict" | "signed_out" | "error";
export type Theirs = { version: number; doc: Doc };
export type Draft = { base: number; doc: Doc; at: number };
export type Store = { set(d: Draft): void; clear(): void };
type Opt = {
  version: number; doc: Doc; read: () => Doc; store: Store;
  put: (version: number, doc: Doc) => Promise<{ version: number; status: string }>;
  on: (s: SaveState, message?: string) => void; saved?: (r: { version: number; status: string }) => void; conflict: (mine: Doc, theirs: Theirs) => void;
  idle?: number; max?: number; retry?: number;
};
/** 원고 자동 저장. 입력이 멈추고 1초 뒤, 쉬지 않고 쓰면 10초마다 보낸다. 서버가 확인하기 전의 글은 브라우저에 남긴다. */
export class Saver {
  version: number; state: SaveState = "saved";
  private o: Opt; private last: string; private sent?: string; private dirty = false; private since = 0; private gen = 0;
  private timer?: ReturnType<typeof setTimeout>; private keep?: ReturnType<typeof setTimeout>; private busy?: Promise<void>; private locked = false; private tries = 0;
  constructor(o: Opt) { this.o = o; this.version = o.version; this.last = JSON.stringify(cleanDoc(o.doc)); }

  private set(s: SaveState, m?: string) { if (s !== this.state || m) { this.state = s; this.o.on(s, m); } }
  /** 입력할 때마다 부른다. 무거운 일은 하지 않고 시각만 잡는다. */
  change() {
    this.gen++;
    if (!this.dirty) { this.dirty = true; this.since = Date.now(); }
    if (this.locked) { this.stash(); return; }
    if (this.state === "saved") this.set("dirty");
    this.stash(); this.plan(Math.min(this.o.idle ?? 1000, Math.max(0, this.since + (this.o.max ?? 10_000) - Date.now())));
  }
  private stash() { this.keep ??= setTimeout(() => this.stashNow(), 300); }
  stashNow() { clearTimeout(this.keep); this.keep = undefined; if (this.dirty) try { this.o.store.set({ base: this.version, doc: this.o.read(), at: Date.now() }); } catch { /* 저장 공간이 없으면 서버 저장만 믿는다 */ } }
  private plan(ms: number) { clearTimeout(this.timer); this.timer = setTimeout(() => void this.run(), ms); }

  private run(): Promise<void> { return (this.busy ??= this.send().finally(() => { this.busy = undefined; if (this.dirty && !this.locked && (this.state === "saved" || this.state === "dirty")) this.plan(this.o.idle ?? 1000); })); }
  private async send() {
    clearTimeout(this.timer); if (!this.dirty || this.locked) return;
    const gen = this.gen, doc = cleanDoc(this.o.read()), json = JSON.stringify(doc);
    if (json === this.last) { this.dirty = false; this.clean(); return this.set("saved"); }
    this.set("saving"); this.since = Date.now();
    try {
      const r = await this.o.put(this.version, doc); this.done(r, json, gen);
    } catch (e) {
      const x = e as ApiError; this.stashNow();
      if (x.status === 409 && x.data?.doc) {
        // 저장은 됐는데 응답만 끊긴 경우: 서버에 있는 글이 내가 보낸 글이면 충돌이 아니다.
        const theirs = JSON.stringify(cleanDoc(x.data.doc));
        if (theirs === json || theirs === this.sent) { this.version = x.data.version; this.last = theirs; this.sent = undefined; if (theirs === json) return this.done({ version: x.data.version, status: "drafting" }, json, gen); this.set("dirty"); return; }
        this.locked = true; this.set("conflict"); this.o.conflict(this.o.read(), { version: x.data.version, doc: x.data.doc });
      } else if (x.status === 0 || x.status >= 500 || x.status === 429) {
        if (x.status === 0) this.sent = json;
        this.set("offline", x.message); this.plan(Math.min(30_000, (this.o.retry ?? 2000) * 2 ** Math.min(4, this.tries++)));
      } else if (x.status === 401) { this.set("signed_out"); this.plan(10_000); }
      else this.set("error", x.message ?? "저장하지 못했습니다.");
    }
  }
  private done(r: { version: number; status: string }, json: string, gen: number) {
    this.version = r.version; this.last = json; this.sent = undefined; this.tries = 0;
    if (gen === this.gen) { this.dirty = false; this.clean(); this.set("saved"); } else { this.stashNow(); this.set("dirty"); }
    this.o.saved?.(r);
  }
  private clean() { clearTimeout(this.keep); this.keep = undefined; this.o.store.clear(); }
  /** 연결이 돌아왔거나 화면을 떠날 때 바로 보낸다. */
  now() { if (this.dirty && !this.locked) void this.run(); }
  /** AI 요청 전처럼 서버 원고가 화면과 같아야 할 때 쓴다. */
  async flush(): Promise<number> {
    for (let i = 0; i < 5 && this.dirty; i++) { await this.run(); if (["offline", "conflict", "signed_out", "error"].includes(this.state)) throw new ApiError(0, "unsaved", "원고를 저장하지 못했습니다. 저장된 뒤에 다시 시도하세요."); }
    return this.version;
  }
  /** 서버가 바꾼 원고를 화면에 반영한 뒤 부른다. */
  adopt(version: number, doc: Doc) { clearTimeout(this.timer); this.version = version; this.last = JSON.stringify(cleanDoc(doc)); this.sent = undefined; this.dirty = false; this.locked = false; this.tries = 0; this.gen++; this.clean(); this.set("saved"); }
  stop() { this.stashNow(); this.now(); }
}

const PRE = "draft:";
const tab = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : String(Math.random());
let held = false;
/** 이 탭이 살아 있다는 표시. 다른 탭이 쓰는 중인 글을 가져가지 않게 한다. */
export function holdTab() { if (!held && navigator.locks) { held = true; void navigator.locks.request(`tab:${tab}`, () => new Promise(() => {})); } }
export const draftStore = (episode: string): Store => { const k = `${PRE}${episode}:${tab}`; return { set: (d) => localStorage.setItem(k, JSON.stringify(d)), clear: () => localStorage.removeItem(k) }; };
/** 닫힌 탭이 남긴 글을 최근 순서로 찾는다. */
export async function orphans(episode: string): Promise<(Draft & { key: string })[]> {
  const alive = new Set((await navigator.locks?.query())?.held?.map((l) => l.name) ?? []), out: (Draft & { key: string })[] = [];
  for (const key of Object.keys(localStorage)) if (key.startsWith(`${PRE}${episode}:`)) {
    const t = key.slice(key.lastIndexOf(":") + 1); if (t !== tab && alive.has(`tab:${t}`)) continue;
    try { out.push({ ...(JSON.parse(localStorage.getItem(key)!) as Draft), key }); } catch { localStorage.removeItem(key); }
  }
  return out.sort((a, b) => b.at - a.at);
}
export const drafts = () => Object.keys(localStorage).filter((k) => k.startsWith(PRE));
