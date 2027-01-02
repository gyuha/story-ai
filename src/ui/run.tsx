"use client";
import { useEffect, useRef, useState } from "react";
import { get, post, usd } from "./api.ts";
import { Act, toast } from "./parts.tsx";
import { CopyIcon, RefreshCwIcon } from "lucide-react";

export type Item = { kind: string; id?: string; label: string; included: boolean; reason?: string };
export type Run = { id: string; task: string; taskName: string; status: "queued" | "running" | "succeeded" | "failed" | "cancelled"; modelName: string; provider: string; episodeId: string | null; text: string; result: any; items: Item[]; reserved: number | null; cost: number | null; error: string | null; message: string | null; createdAt: number; proposals?: P[] };
export type P = { id: string; runId: string; kind: "episode" | "bible" | "plot" | "foreshadow" | "summary"; target: string | null; base: number | null; original: string; value: any; status: string };
export const live = (s: string) => s === "queued" || s === "running";

/** 내 키로 연결한 모델은 가격을 모를 수 있다. 그때 reserve는 null이다. */
export type Cost = { reserve: number | null; modelName: string; provider: string; error?: undefined } | { error: string };
/** 요청 글은 길이만 비용에 영향을 준다. 글자마다 다시 묻지 않게 500자 단위로 올린다. */
export const pad = (t: string) => "가".repeat(Math.ceil(t.length / 500) * 500);
/** 보내기 전에 드는 비용. 비용 계산은 AI를 쓰지 않는다. body가 바뀔 때만 다시 묻고, null이면 묻지 않는다. 원고가 저장되지 않은 동안(hold)에는 미뤄 자동 저장의 간격을 건드리지 않는다. more는 묻는 순간의 원고 버전처럼 늘 바뀌는 값을 준다. */
export function useCost(work: string, body: object | null, more?: () => object, hold = false) {
  const key = body && JSON.stringify(body), [c, set] = useState<Cost>(), extra = useRef(more), asked = useRef<string>(undefined); extra.current = more;
  useEffect(() => {
    if (!key) { asked.current = undefined; set(undefined); return; } if (hold || asked.current === key) return; let on = true;
    const t = setTimeout(async () => { try { const r = await post(`/works/${work}/ai/estimate`, { ...JSON.parse(key), ...extra.current?.() }); if (on) { asked.current = key; set(r); } } catch (e) { if (on) { asked.current = key; set({ error: (e as Error).message }); } } }, 400);
    return () => { on = false; clearTimeout(t); };
  }, [work, key, hold]);
  return c;
}
/** 버튼 안이나 옆에 붙이는 짧은 비용 */
export const Most = ({ c }: { c?: Cost }) => (c && c.error === undefined && c.reserve !== null ? <small>최대 {usd(c.reserve)}</small> : null);
/** 진행 상황을 받는다. 끊기거나 조용하면 받은 위치부터 스스로 다시 연결한다. */
export function useRun(work: string, id: string | null, done?: (r: Run) => void) {
  const [run, set] = useState<Run>(), [text, setText] = useState(""), cb = useRef(done); cb.current = done;
  useEffect(() => {
    if (!id) return; set(undefined); setText("");
    let body = "", at = 0, seen = Date.now(), es: EventSource | undefined, retry: ReturnType<typeof setTimeout>, over = false; const url = `/works/${work}/runs/${id}`;
    const stop = () => { over = true; clearInterval(watch); clearTimeout(retry); es?.close(); };
    const finish = async () => { stop(); for (let i = 0; ; i++) try { const r = await get<Run>(url); set(r); setText(r.text); cb.current?.(r); return; } catch { if (i > 20) return; await new Promise((r) => setTimeout(r, 2000)); } };
    const connect = () => {
      if (over) return; seen = Date.now(); es?.close(); es = new EventSource(`/api${url}/events?from=${at}`); const on = (n: string, f: (d: any) => void) => es!.addEventListener(n, (e) => { seen = Date.now(); f(JSON.parse((e as MessageEvent).data)); });
      on("status", (d) => set((r) => (r ? { ...r, status: d.status } : r)));
      on("text", (d) => { if (d.from > at) return connect(); body = body.slice(0, d.from) + d.text; at = body.length; setText(body); }); on("beat", () => {}); on("done", () => void finish());
      es.onerror = () => { if (over) return; es!.close(); clearTimeout(retry); retry = setTimeout(connect, 1500); };
    };
    const watch = setInterval(() => { if (Date.now() - seen > 40_000) connect(); }, 5000);
    get<Run>(url).then((r) => { if (over) return; set(r); if (live(r.status)) connect(); else { stop(); setText(r.text); cb.current?.(r); } }, () => connect());
    return stop;
  }, [work, id]);
  return { run, text };
}
export function Basis({ run }: { run: Pick<Run, "items" | "modelName" | "cost"> & { refs?: Item[] } }) {
  const used = run.items.filter((i) => i.included), not = run.items.filter((i) => !i.included), refs = run.refs ?? [];
  return <details className="basis"><summary>참고한 것 {used.length + refs.length}개, {run.modelName}{run.cost !== null && `, ${usd(run.cost)}`}</summary><ul className="plain">{used.map((i, n) => <li key={n}>{i.label}</li>)}{refs.map((i, n) => <li key={`r${n}`}>찾아 읽음: {i.label}</li>)}{not.map((i, n) => <li key={`n${n}`}>빠짐: {i.label}{i.reason && ` (${i.reason})`}</li>)}</ul></details>;
}
export function RunLive({ work, id, done, quiet, retry }: { work: string; id: string; done?: (r: Run) => void; quiet?: boolean; retry?: () => void }) {
  const { run, text } = useRun(work, id, done), on = !run || live(run.status);
  if (!on && run!.status === "succeeded") return null;
  return <div className="live" aria-busy={on}>
    <p role="status">{on ? <><span className="dots" aria-hidden />{run ? `${run.taskName}: ${run.status === "queued" ? "차례를 기다리는 중" : `${run.modelName}이 쓰는 중`}` : "연결하는 중"}</> : run!.status === "cancelled" ? "취소했습니다. 받은 글은 남아 있습니다." : run!.message}</p>
    {!!text && !quiet && <div className="sug pre">{text}</div>}
    <div className="row">{on ? <Act run={() => post(`/works/${work}/runs/${id}/cancel`)}>취소</Act> : <>{!!text && !quiet && <Act run={async () => { await navigator.clipboard.writeText(text); toast("받은 글을 복사했습니다."); }}><CopyIcon />받은 글 복사</Act>}{retry && <Act className="btn main" run={retry}><RefreshCwIcon />다시 요청</Act>}</>}{run && on && run.reserved !== null && <span className="muted">최대 {usd(run.reserved)}</span>}</div>
    {!on && run && <Basis run={run} />}
  </div>;
}
