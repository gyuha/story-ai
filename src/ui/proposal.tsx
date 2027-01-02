"use client";
import { useState } from "react";
import { ApiError, post, usd } from "./api.ts";
import { Act, Diff, epName, phone, toast } from "./parts.tsx";
import { Basis, type P, type Run } from "./run.tsx";
import { tail } from "./editor.ts";
import { useSpace } from "./ctx.ts";
import { BookMarkedIcon, CheckIcon, ClapperboardIcon, CopyIcon, PencilIcon, ScrollTextIcon, SparklesIcon, SproutIcon, XIcon } from "lucide-react";
import { KindIcon } from "./icons.tsx";

const KIND: Record<string, string> = { character: "인물", place: "장소", faction: "세력", item: "사물", term: "용어", event: "사건", rule: "세계 규칙" };
const LABEL = { episode: "원고", bible: "설정", plot: "장면 계획", foreshadow: "복선", summary: "줄거리" };
const ICON = { episode: SparklesIcon, bible: BookMarkedIcon, plot: ClapperboardIcon, foreshadow: SproutIcon, summary: ScrollTextIcon };
/** 제안에서 작가가 고칠 수 있는 글 한 덩어리 */
export const textOf = (p: P): string => p.kind === "episode" ? p.value.text : p.kind === "plot" ? p.value.outline.join("\n") : p.kind === "summary" ? p.value.summary : p.kind === "foreshadow" ? p.value.detail ?? "" : p.value.fact ? p.value.fact.body : p.value.entry.description;
export const withText = (p: P, t: string): object => p.kind === "episode" ? { text: t } : p.kind === "plot" ? { outline: t.split("\n").map((x) => x.trim()).filter(Boolean) } : p.kind === "summary" ? { summary: t } : p.kind === "foreshadow" ? { detail: t } : p.value.fact ? { fact: { ...p.value.fact, body: t } } : { entry: { ...p.value.entry, description: t } };

/** AI 제안 하나. 수락하기 전에는 아무것도 바뀌지 않는다. */
export function Proposal({ p, run, done }: { p: P; run?: Run; done: () => void }) {
  const I = ICON[p.kind], s = useSpace(), [edit, setEdit] = useState<string>(), [moved, setMoved] = useState(false), ed = s.editor.current;
  const where = p.target && (s.eps.get(p.target) ? epName(s.eps.get(p.target)!) : p.kind === "bible" ? s.names.find((n) => n.id === p.target)?.name : ""), put = p.kind === "episode" && !p.original, title = p.kind === "bible" && p.value.entry ? `새 ${KIND[p.value.entry.kind]}: ${p.value.entry.name}` : p.kind === "foreshadow" ? (p.target ? `복선 회수: ${p.value.title}` : `새 복선: ${p.value.title}`) : `${p.kind === "episode" && run ? run.taskName : LABEL[p.kind]}${where ? `: ${where}` : ""}`;
  // 휴대폰에서는 AI 창이 원고를 덮으므로, 원고를 보여 줄 때 창을 닫는다.
  const show = () => { if (phone()) s.go(`write/${p.target}`); };
  const accept = async (place?: { from: number; to: number }) => {
    const value = edit === undefined ? undefined : withText(p, edit), here = p.kind === "episode" && ed?.episodeId === p.target;
    try {
      if (here) await ed.change((version) => post(`/works/${s.workId}/proposals/${p.id}`, { accept: true, value, version, place: place ?? ed.where(p) ?? undefined })).then((r) => { show(); const undo = ed.land(r.at); toast("원고에 반영했습니다.", { label: "되돌리기", run: undo }); });
      else await post(`/works/${s.workId}/proposals/${p.id}`, { accept: true, value, place });
    } catch (e) { if (e instanceof ApiError && e.code === "target_changed") { setMoved(true); return; } throw e; }
    if (!here) toast(p.kind === "episode" ? "원고에 반영했습니다. 이력에서 되돌릴 수 있습니다." : "저장했습니다."); s.changed(p.kind); done();
  };
  return <article className="prop" aria-label={`제안. ${title}`}>
    <h3>{p.kind === "bible" && p.value.entry ? <KindIcon k={p.value.entry.kind} /> : <I />}{title}</h3>
    {put && !moved && <p className="muted">{tail(p.value.before) ? `‘${tail(p.value.before)}’ 뒤에 들어갑니다.` : "원고 맨 앞에 들어갑니다."}{ed?.episodeId === p.target && <> <button className="link" onClick={() => { const w = s.editor.current?.where(p); if (w) { show(); s.editor.current!.reveal(w.from); } else toast("그 자리의 글이 바뀌었습니다. 수락하면 넣을 자리를 다시 고릅니다."); }}>자리 보기</button></>}</p>}
    {edit !== undefined ? <textarea className="body" rows={Math.min(18, 4 + Math.ceil(edit.length / 40))} aria-label="고쳐서 수락할 글" value={edit} onChange={(e) => setEdit(e.target.value)} />
      : p.kind === "episode" && p.original ? <div className="sug"><Diff a={p.original} b={p.value.text} /></div>
      : p.kind === "plot" ? <ol className="sug">{p.value.outline.map((o: string, i: number) => <li key={i}>{o}</li>)}</ol> : <div className="sug pre">{textOf(p) || "이 회차에서 회수한 것으로 표시합니다."}</div>}
    {p.value.quote && <p className="muted">근거: “{p.value.quote}”</p>}
    {moved ? <div className="warn" role="alert"><p>제안을 만든 뒤 그 자리의 글이 바뀌었습니다. 자동으로 끼워 넣지 않았습니다.</p><p>{ed?.episodeId === p.target ? "원고에서 넣을 자리를 누르거나 바꿀 문장을 고른 뒤 아래 버튼을 누르세요." : "이 회차의 원고를 열고 넣을 자리를 고르세요."}</p>
      <div className="row"><Act className="btn main" disabled={ed?.episodeId !== p.target} run={() => accept(s.editor.current!.range())}>고른 자리에 넣기</Act><Act run={async () => { await navigator.clipboard.writeText(edit ?? textOf(p)); toast("제안한 글을 복사했습니다."); }}><CopyIcon />복사</Act></div></div>
      : <div className="row"><Act className="btn main" run={() => accept()}><CheckIcon />{edit === undefined ? "수락" : "고친 글로 수락"}</Act>{(p.kind !== "foreshadow" || !p.target) && <button className="btn" onClick={() => setEdit(edit === undefined ? textOf(p) : undefined)}>{edit === undefined && <PencilIcon />}{edit === undefined ? "고쳐서 수락" : "고치기 취소"}</button>}<Act run={async () => { await post(`/works/${s.workId}/proposals/${p.id}`, { accept: false }); toast("제안을 거절했습니다. 바뀐 것은 없습니다."); done(); }}><XIcon />거절</Act></div>}
    {run && <Basis run={run} />}
  </article>;
}
export const most = (reserve: number | null, provider?: string) => (provider === "chatgpt" ? <>ChatGPT 요금제 사용 중. <a className="link" href="https://chatgpt.com/settings/usage" rel="noreferrer" target="_blank">사용량 관리</a></> : provider === "claude-code" ? "Claude 구독의 사용량을 씁니다." : reserve === null ? "비용은 연결한 제공사의 요금을 따릅니다." : `비용은 최대 ${usd(reserve)}이고 보통 그보다 적습니다.`);
export const costLine = (e: { reserve: number | null; modelName: string; provider?: string } | undefined) => (e ? <>{e.modelName}로 보냅니다. {most(e.reserve, e.provider)}</> : "비용을 계산하는 중입니다.");
