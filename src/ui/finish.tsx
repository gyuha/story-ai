"use client";
import { useEffect, useState } from "react";
import { patch, post } from "./api.ts";
import { Act, Loading, oops, toast, useGet } from "./parts.tsx";
import { live, RunLive, type P, type Run } from "./run.tsx";
import { costLine, textOf, withText } from "./proposal.tsx";
import { useSpace } from "./ctx.ts";
import { BookMarkedIcon, ChevronLeftIcon, CircleCheckIcon, ScrollTextIcon, SparklesIcon, SproutIcon } from "lucide-react";

const KIND: Record<string, string> = { character: "인물", place: "장소", faction: "세력", item: "사물", term: "용어", event: "사건" };
/** 회차 정리. 맞는 것만 저장하고, 고르지 않은 것은 이후 AI가 참고하지 않는다. */
export function Finish({ id }: { id: string }) {
  const s = useSpace(), e = s.eps.get(id), base = `/works/${s.workId}`, runs = useGet<Run[]>(`${base}/runs?episode=${id}&task=summarize`), last = runs.data?.[0], props = useGet<P[]>(`${base}/proposals?status=pending&episode=${id}`), [est, setEst] = useState<any>(), [pick, setPick] = useState<Record<string, boolean>>({}), [text, setText] = useState<Record<string, string>>({});
  const list = last?.status === "succeeded" ? (props.data ?? []).filter((p) => p.runId === last.id) : [], on = (p: P) => pick[p.id] ?? p.kind !== "foreshadow", load = () => { void runs.load(); void props.load(); };
  useEffect(() => { if (e?.chars) post(`${base}/ai/estimate`, { task: "summarize", episodeId: id }).then(setEst, (x) => setEst({ error: x.message })); }, [id]);
  if (!e) return <div className="scroll"><p>회차를 찾을 수 없습니다.</p></div>;
  if (!runs.data || !props.data) return <div className="scroll"><Loading error={runs.error ?? props.error} retry={load} /></div>;
  const done = async (how: string) => { await patch(`${base}/episodes/${id}`, { status: "done" }); s.changed("episode"); s.changed("bible"); s.go(`write/${id}`); toast(`${e.no}화를 완료했습니다. ${how}`); };
  const save = async () => { let n = 0; for (const p of list) { const t = text[p.id]; await post(`${base}/proposals/${p.id}`, on(p) ? { accept: true, ...(t !== undefined && t !== textOf(p) ? { value: withText(p, t) } : {}) } : { accept: false }); if (on(p)) n++; } await done(`${n}개를 저장했습니다.`); };
  const row = (p: P, label: string, sub?: string) => <div className="pickrow" key={p.id}><label className="check"><input type="checkbox" checked={on(p)} onChange={(ev) => setPick({ ...pick, [p.id]: ev.target.checked })} /><span><b>{label}</b>{sub && <><br /><span className="muted">{sub}</span></>}</span></label>
    {!(p.kind === "foreshadow" && p.target) && <textarea rows={2} aria-label={`${label} 내용`} value={text[p.id] ?? textOf(p)} onChange={(ev) => setText({ ...text, [p.id]: ev.target.value })} />}{p.value.quote && <button className="link" onClick={() => s.go(`write/${id}?find=${encodeURIComponent(p.value.quote)}`)}>본문에서 보기: “{p.value.quote.slice(0, 40)}”</button>}</div>;
  const sum = list.find((p) => p.kind === "summary"), bible = list.filter((p) => p.kind === "bible"), seeds = list.filter((p) => p.kind === "foreshadow"), back = <button className="btn" onClick={() => s.go(`write/${id}`)}><ChevronLeftIcon />원고로 돌아가기</button>;
  const start = async () => { await post(`${base}/ai`, { task: "summarize", episodeId: id }); await runs.load(); };
  return <div className="scroll"><div className="doc">
    {last && live(last.status) ? <section className="panelbox"><RunLive work={s.workId} id={last.id} done={load} quiet /><p className="muted">다른 화면으로 가도 계속 진행됩니다.</p>{back}</section>
    : list.length ? <><p className="muted">맞는 항목만 남기세요. 저장한 내용만 다음 회차의 AI가 참고합니다.{last!.result?.dropped ? ` 본문에 근거가 없는 ${last!.result.dropped}건은 뺐습니다.` : ""}</p>
      {sum && <section className="panelbox"><h2><ScrollTextIcon />줄거리</h2>{row(sum, "이 회차의 줄거리")}</section>}
      {!!bible.length && <section className="panelbox"><h2><BookMarkedIcon />새로 나온 설정</h2>{bible.map((p) => p.value.entry ? row(p, p.value.entry.name, `새 ${KIND[p.value.entry.kind]}`) : row(p, s.names.find((n) => n.id === p.target)?.name ?? "설정", "등록된 설정에 사실 추가"))}</section>}
      {!!seeds.length && <section className="panelbox"><h2><SproutIcon />복선</h2>{seeds.map((p) => row(p, p.value.title, p.target ? "이 회차에서 회수함" : "새 복선으로 등록"))}</section>}
      <section className="row"><Act className="btn main" run={() => save().catch((x) => { load(); throw x; })}><CircleCheckIcon />선택한 항목 저장하고 완료</Act><Act run={() => done("정리 후보는 저장하지 않았습니다.")}>정리 없이 완료</Act>{back}</section></>
    : <section className="panelbox stack"><p>{e.no}화의 줄거리, 새로 나온 설정, 복선 후보를 AI가 뽑습니다. 고른 것만 저장되고, 다음 회차를 쓸 때 AI가 참고합니다.</p><p className="muted">{e.chars ? est?.error ?? costLine(est) : "본문이 비어 있어 정리할 내용이 없습니다."}</p>
      {last && last.status !== "succeeded" && <p className="secret" role="alert">{last.message ?? "취소했습니다."}</p>}{last?.status === "succeeded" && <p className="muted">앞서 정리한 후보는 모두 처리했습니다.{e.stale && " 그 뒤에 원고를 고쳤습니다."}</p>}
      <div className="row"><Act className="btn main" disabled={!e.chars} run={() => start().catch(oops)}><SparklesIcon />AI로 정리하기</Act><Act run={() => done("정리는 나중에 할 수 있습니다.")}>정리 없이 완료</Act>{back}</div></section>}
  </div></div>;
}
