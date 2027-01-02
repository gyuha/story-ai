"use client";
import { useCallback, useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { diffWordsWithSpace, diffLines } from "diff";
import { ApiError, get } from "./api.ts";
import { RefreshCwIcon, XIcon } from "lucide-react";

type Undo = { label: string; run: () => void };
let show: ((t: string, act?: Undo) => void) | undefined;
export const toast = (t: string, act?: Undo) => show?.(t, act);
export const oops = (e: unknown) => { if ((e as Error).name !== "AbortError") toast(e instanceof ApiError ? e.message : "처리하지 못했습니다. 다시 시도하세요."); };
export function Toaster() {
  const [{ t, act }, set] = useState<{ t: string; act?: Undo }>({ t: "" }), timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => { show = (t, act) => { set({ t, act }); clearTimeout(timer.current); timer.current = setTimeout(() => set({ t: "" }), act ? 10_000 : Math.max(3500, t.length * 90)); }; }, []);
  return <div className={t ? "toast" : "sr"} role="status">{t}{act && <button className="btn" onClick={() => { set({ t: "" }); act.run(); }}>{act.label}</button>}</div>;
}

export const phone = () => matchMedia("(max-width:760px)").matches;
/** 서버에서 읽는다. 다시 읽는 동안 앞의 내용을 그대로 보여 준다. */
export function useGet<T = any>(path: string | null): { data?: T; error?: ApiError; load: () => Promise<void>; set: (d: T) => void } {
  const [s, set] = useState<{ path: string | null; data?: T; error?: ApiError }>({ path }), live = useRef(path); live.current = path;
  const load = useCallback(async () => { if (!path) return; try { const data = await get<T>(path); if (live.current === path) set({ path, data }); } catch (error) { if (live.current === path) set((o) => ({ path, data: o.path === path ? o.data : undefined, error: error as ApiError })); } }, [path]);
  useEffect(() => { void load(); }, [load]);
  return { ...(s.path === path ? { data: s.data, error: s.error } : {}), load, set: useCallback((data: T) => set({ path: live.current, data }), []) };
}
export function Loading({ error, retry }: { error?: ApiError; retry?: () => void }) {
  return error ? <div className="warn" role="alert"><p>{error.message}</p>{retry && <button className="btn" onClick={retry}><RefreshCwIcon />다시 시도</button>}</div> : <p className="muted" role="status">불러오는 중입니다.</p>;
}

/** 누르는 동안 다시 눌리지 않고, 실패하면 이유를 알리는 버튼 */
export function Act({ run, children, className = "btn", disabled, ...rest }: { run: () => unknown; children: ReactNode; className?: string; disabled?: boolean } & Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "onClick" | "children">) {
  const [busy, set] = useState(false), live = useRef(true); useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  return <button type="button" {...rest} className={className} disabled={disabled} aria-busy={busy || undefined} onClick={async () => { if (busy) return; set(true); try { await run(); } catch (e) { oops(e); } if (live.current) set(false); }}>{children}</button>;
}
/** 탭 줄. 좌우 화살표로도 옮긴다. 내용 칸은 id를 panel(k)로, aria-labelledby를 `${id}-${k}`로 준다. */
export function Tabs<K extends string>({ id, label, items, cur, pick, panel, children }: { id: string; label: string; items: readonly (readonly [K, string, ReactNode, ReactNode?])[]; cur: K; pick: (k: K) => void; panel: (k: K) => string; children?: ReactNode }) {
  return <div className="tabs"><div role="tablist" aria-label={label}>{items.map(([k, t, icon, more], i) => <button key={k} role="tab" id={`${id}-${k}`} aria-selected={cur === k} aria-controls={panel(k)} tabIndex={cur === k ? 0 : -1} onClick={() => pick(k)} onKeyDown={(e) => { const d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? items.length - 1 : 0; if (d) { const n = items[(i + d) % items.length][0]; pick(n); document.getElementById(`${id}-${n}`)?.focus(); } }}>{icon}{t}{more}</button>)}</div>{children}</div>;
}
/** read는 읽는 창이다. 제목과 닫기 버튼이 늘 보이고, 아래쪽 입력칸으로 건너뛰지 않고 맨 위에서 시작한다. */
export function Dialog({ title, close, children, wide, read }: { title: string; close: () => void; children: ReactNode; wide?: boolean; read?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null), id = useId();
  useEffect(() => { const d = ref.current!, back = document.activeElement as HTMLElement | null; d.showModal();
    // 창을 열면 닫기 버튼이 아니라 첫 입력칸에서 시작한다.
    if (!read) d.querySelector<HTMLElement>("input:not([type=checkbox],[type=radio]),textarea,select")?.focus();
    return () => { d.close(); back?.isConnected && back.focus(); }; }, []);
  return <dialog ref={ref} className={wide ? "dlg wide" : read ? "dlg read" : "dlg"} aria-labelledby={id} onCancel={(e) => { e.preventDefault(); close(); }}>
    <div className="dhead"><h2 id={id}>{title}</h2><button type="button" className="btn" onClick={close}><XIcon />닫기</button></div>{children}</dialog>;
}
export function Field({ label, children, full, hint }: { label: string; children: ReactNode; full?: boolean; hint?: string }) { return <label className={full ? "field full" : "field"}><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>; }
export const formData = (e: FormEvent<HTMLFormElement>) => { e.preventDefault(); return Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>; };
/** 저장하고 실패하면 이유를 폼 안에 보여 준다. */
export function Form({ run, children, className }: { run: (d: Record<string, string>) => unknown; children: ReactNode; className?: string }) {
  const [err, set] = useState(""), [busy, setBusy] = useState(false);
  return <form className={className} onSubmit={async (e) => { const d = formData(e); if (busy) return; set(""); setBusy(true); try { await run(d); } catch (x) { set(x instanceof ApiError ? x.message : (x as Error).message || "처리하지 못했습니다."); } setBusy(false); }}>{children}{err && <p className="err full" role="alert">{err}</p>}</form>;
}

export function parts(a: string, b: string) { return diffWordsWithSpace(a, b, { timeout: 1500 }) ?? diffLines(a, b); }
export function Diff({ a, b, only }: { a: string; b: string; only?: "a" | "b" }) {
  return <div className="diff">{parts(a, b).map((p, i) => p.added ? (only !== "a" && <ins key={i}>{p.value}</ins>) : p.removed ? (only !== "b" && <del key={i}>{p.value}</del>) : <span key={i}>{p.value}</span>)}</div>;
}
export type Ep = { id: string; no: number; title: string; status: "idea" | "drafting" | "reviewing" | "done"; chars: number; version: number; hasSummary: boolean; stale: boolean };
export type Volume = { id: string; title: string; outline: string; episodes: Ep[] };
export type WorkData = { id: string; title: string; synopsis: string; archived: boolean; volumes: Volume[]; profile: { genre: string; pov: string; style: string; banned: string[]; goal: number; models: Record<string, string> } };
export const STATUS = { idea: "구상", drafting: "집필 중", reviewing: "검토 중", done: "완료" };
export const epName = (e: { no: number; title: string }) => (e.title.startsWith(`${e.no}화`) ? e.title : `${e.no}화 ${e.title}`);
export const allEps = (w: WorkData) => w.volumes.flatMap((v) => v.episodes);
export function EpSelect({ work, value, set, none, ...rest }: { work: WorkData; value: string | null; set: (v: string | null) => void; none: string } & Omit<React.SelectHTMLAttributes<HTMLSelectElement>, "value">) {
  const eps = allEps(work);
  return <select {...rest} value={value ?? ""} onChange={(e) => set(e.target.value || null)}><option value="">{none}</option>{value && !eps.some((e) => e.id === value) && <option value={value}>휴지통에 있는 회차</option>}{eps.map((e) => <option key={e.id} value={e.id}>{epName(e)}</option>)}</select>;
}
export const useStored = <T,>(key: string, init: T): [T, (v: T) => void] => {
  const [v, set] = useState(init);
  useEffect(() => { try { const s = localStorage.getItem(key); if (s) set(JSON.parse(s)); } catch { /* 잘못된 값은 버린다 */ } }, [key]);
  return [v, useCallback((x: T) => { set(x); try { localStorage.setItem(key, JSON.stringify(x)); } catch { /* 기억하지 못해도 동작은 한다 */ } }, [key])];
};
