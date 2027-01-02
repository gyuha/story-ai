"use client";
import { useEffect, useRef, useState } from "react";
import { api, del, get, num, post, put, when } from "./api.ts";
import { Act, Dialog, epName, EpSelect, Field, Form, Loading, oops, toast, useGet } from "./parts.tsx";
import { Basis, live, RunLive, type Run } from "./run.tsx";
import { useSpace } from "./ctx.ts";
import { BrushIcon, FileTextIcon, FileUpIcon, GlobeIcon, HistoryIcon, LibraryIcon, LinkIcon, MessageCircleIcon, PlusIcon, SearchIcon, StickyNoteIcon, Trash2Icon, UnlinkIcon, UploadIcon, type LucideIcon } from "lucide-react";

type Src = { url: string; title: string; cited: string };
type Note = { id: string; kind: string; title: string; body: string; tags: string[]; updatedAt: number; links: { episodeId: string | null; entryId: string | null }[]; sources: Src[]; files: { id: string; mime: string; size: number; role: string }[] };
type Found = { segments: { text: string; sources: Src[] }[]; question: string };
const KIND: Record<string, string> = { memo: "메모", research: "조사", link: "링크", file: "파일" }, split = (t: string) => t.split(",").map((x) => x.trim()).filter(Boolean);
const ICON: Record<string, LucideIcon> = { memo: StickyNoteIcon, research: GlobeIcon, link: LinkIcon, file: FileTextIcon };
const useNotes = () => { const s = useSpace(), n = useGet<Note[]>(`/works/${s.workId}/notes`); useEffect(() => { if (s.tick.note) void n.load(); }, [s.tick.note]); return n; };

export function ResearchList() {
  const s = useSpace(), n = useNotes(), [tag, setTag] = useState(""), all = n.data ?? [], tags = [...new Set(all.flatMap((x) => x.tags))].sort(), list = all.filter((x) => !tag || x.tags.includes(tag));
  const item = (id: string, t: string, I: LucideIcon, k?: string) => <li key={id}><button aria-current={(s.id ?? "new") === id ? "page" : undefined} onClick={() => s.go(`research/${id}`)}><I /><span className="grow">{t}</span>{k && <small>{k}</small>}</button></li>;
  return <><h2>찾기</h2><ul>{item("new", "새 조사", SearchIcon)}{item("ask", "자료에 묻기", MessageCircleIcon)}{item("add", "자료 추가", PlusIcon)}</ul><h2>자료함</h2>{!!tags.length && <select aria-label="태그로 거르기" value={tag} onChange={(e) => setTag(e.target.value)}><option value="">모든 태그</option>{tags.map((t) => <option key={t}>{t}</option>)}</select>}
    {!n.data ? <Loading error={n.error} /> : list.length ? <ul>{list.map((x) => item(x.id, x.title, ICON[x.kind] ?? StickyNoteIcon, KIND[x.kind]))}</ul> : <p className="muted pad">아직 자료가 없습니다.</p>}</>;
}
export function Research() {
  const s = useSpace(), id = s.id ?? "new";
  return <div className="scroll"><div className="doc">{id === "new" ? <Find /> : id === "ask" ? <AskNotes /> : id === "add" ? <Add /> : <One id={id} />}</div></div>;
}

/** 조사 글을 제목과 문단으로 나누고, 근거가 있는 부분에만 출처 번호를 붙인다. */
function Findings({ r }: { r: Found }) {
  const urls = [...new Map(r.segments.flatMap((x) => x.sources).map((x) => [x.url, x])).values()], out: React.ReactNode[][] = [[]];
  r.segments.forEach((seg, i) => { const ls = seg.text.split("\n"); ls.forEach((l, j) => { if (j) out.push([]); const last = out.at(-1)!; if (l) last.push(<span key={`${i}-${j}`}>{l}</span>); if (j === ls.length - 1) for (const u of new Map(seg.sources.map((x) => [x.url, x])).values()) last.push(<sup key={`${i}-${u.url}`}><a href={u.url} target="_blank" rel="noreferrer" title={u.title}>[{urls.findIndex((x) => x.url === u.url) + 1}]</a></sup>); }); });
  return <><div className="found">{out.map((l, i) => { const t = (l[0] as { props?: { children?: string } } | undefined)?.props?.children ?? ""; return !l.length ? null : t.startsWith("## ") ? <h3 key={i}>{t.slice(3)}</h3> : <p key={i}>{l}</p>; })}</div><Sources list={urls} /></>;
}
function Sources({ list }: { list: Src[] }) {
  return list.length ? <section><h3><GlobeIcon />출처</h3><ol className="srcs">{list.map((x) => <li key={x.url}><a href={x.url} target="_blank" rel="noreferrer">{x.title || x.url}</a> <span className="muted">{URL.canParse(x.url) ? new URL(x.url).hostname : ""}</span>{x.cited && <blockquote>{x.cited}</blockquote>}</li>)}</ol></section> : null;
}
type Open = { id: string; from?: DOMRect };
function Find() {
  const s = useSpace(), base = `/works/${s.workId}`, runs = useGet<Run[]>(`${base}/runs?task=research`), [cur, setCur] = useState<string>(), [open, setOpen] = useState<Open>(), id = cur ?? runs.data?.find((r) => live(r.status))?.id, past = runs.data?.filter((r) => r.id !== id) ?? [], shown = runs.data?.find((r) => r.id === open?.id);
  // 방금 시작한 조사가 끝나면 결과를 바로 펼친다.
  const done = async (r: Run) => { await runs.load(); if (r.id === cur && r.status === "succeeded") { setCur(undefined); setOpen({ id: r.id }); } };
  return <><p className="muted">웹에서 찾은 내용을 출처와 함께 정리합니다. 원고와 설정은 보내지 않고, 아래에 적은 질문과 배경만 보냅니다.</p>
    <section className="panelbox"><Form className="stack" run={async (d) => { const { runId } = await post(`${base}/ai`, { task: "research", question: d.q, background: d.bg }); setCur(runId); }}><Field label="조사할 질문" hint="예: 조선 후기 하급 관리의 하루 일과와 녹봉"><textarea name="q" rows={2} required maxLength={2000} /></Field><Field label="배경(선택)" hint="검색에 도움이 되는 시대나 장소만 적으세요."><input name="bg" maxLength={1000} /></Field><div><button className="btn main"><SearchIcon />조사 시작</button></div></Form></section>
    {id && <RunLive key={id} work={s.workId} id={id} done={done} />}
    {!!past.length && <section aria-label="지난 조사"><h2><HistoryIcon />지난 조사</h2><ul className="cards">{past.map((r) => <li key={r.id}><Card r={r} open={(from) => setOpen({ id: r.id, from })} /></li>)}</ul></section>}
    {shown && <Dialog read title={titleOf(shown)} close={() => setOpen(undefined)}><Unfold from={open!.from} />{shown.status === "succeeded" ? <Result r={shown} /> : <RunLive work={s.workId} id={shown.id} done={() => void runs.load()} />}</Dialog>}</>;
}
const titleOf = (r: Run) => r.result?.question ?? (live(r.status) ? "진행 중인 조사" : r.status === "cancelled" ? "취소한 조사" : "실패한 조사");
function Card({ r, open }: { r: Run; open: (from: DOMRect) => void }) {
  const f = r.result as Found | null, gist = f ? f.segments.map((x) => x.text).join("").split("\n").find((l) => l.startsWith("- "))?.slice(2) : r.message, n = new Set(f?.segments.flatMap((x) => x.sources.map((y) => y.url))).size;
  return <button aria-haspopup="dialog" onClick={(e) => open(e.currentTarget.getBoundingClientRect())}><b>{titleOf(r)}</b>{gist && <span className="gist">{gist}</span>}<small>{when(r.createdAt)}{f && <span><GlobeIcon />출처 {n}개</span>}</small></button>;
}
/** 창이 누른 카드 자리에서 커지며 펼쳐진다. */
function Unfold({ from }: { from?: DOMRect }) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!from || matchMedia("(prefers-reduced-motion:reduce)").matches) return;
    const f = requestAnimationFrame(() => { const d = ref.current?.closest("dialog"); if (!d) return; const r = d.getBoundingClientRect(); d.animate([{ transform: `translate(${from.x + from.width / 2 - r.x - r.width / 2}px,${from.y + from.height / 2 - r.y - r.height / 2}px) scale(${from.width / r.width})`, opacity: 0.3 }, { transform: "none", opacity: 1 }], { duration: 220, easing: "cubic-bezier(.2,.8,.2,1)" }); });
    return () => cancelAnimationFrame(f);
  }, []);
  return <span ref={ref} hidden />;
}
function Result({ r }: { r: Run }) {
  const s = useSpace(), res = r.result as Found;
  return <section aria-label="조사 결과"><Findings r={res} /><Form className="form" run={async (d) => { const n = await post(`/works/${s.workId}/notes/from-run`, { runId: r.id, title: d.title, tags: split(d.tags) }); s.changed("note"); toast("자료함에 저장했습니다."); s.go(`research/${n.id}`); }}><Field label="저장할 제목"><input name="title" defaultValue={res.question.slice(0, 200)} maxLength={300} /></Field><Field label="태그" hint="쉼표로 나눕니다."><input name="tags" /></Field><div className="full"><button className="btn main"><LibraryIcon />자료함에 저장</button></div></Form><Basis run={r} /></section>;
}
function AskNotes() {
  const s = useSpace(), n = useNotes(), [pick, setPick] = useState<string[]>([]), [run, setRun] = useState<string>(), [r, setR] = useState<Run>(), title = (id: string) => n.data?.find((x) => x.id === id)?.title ?? "지운 자료";
  return <><p className="muted">고른 자료 안에서만 답합니다. 자료에 없는 것은 없다고 답합니다.</p>{!n.data ? <Loading error={n.error} /> : !n.data.length ? <p>자료함이 비어 있습니다. 먼저 자료를 추가하세요.</p> : <section className="panelbox"><Form className="stack" run={async (d) => { setR(undefined); setRun((await post(`/works/${s.workId}/ai`, { task: "ask_notes", noteIds: pick, question: d.q })).runId); }}>
      <fieldset><legend>읽을 자료</legend>{n.data.map((x) => <label className="check" key={x.id}><input type="checkbox" checked={pick.includes(x.id)} onChange={(e) => setPick(e.target.checked ? [...pick, x.id] : pick.filter((y) => y !== x.id))} /><span>{x.title} <span className="muted">{KIND[x.kind]}</span></span></label>)}</fieldset><Field label="질문"><textarea name="q" rows={2} required maxLength={2000} /></Field><div><button className="btn main" disabled={!pick.length}><MessageCircleIcon />묻기</button></div></Form></section>}
    {run && <RunLive key={run} work={s.workId} id={run} quiet done={setR} />}
    {r?.status === "succeeded" && <section className="panelbox" aria-label="답"><h2><MessageCircleIcon />답</h2>{r.result.answers.map((a: { text: string; noteId: string; quote: string }, i: number) => <div key={i} className="stack"><p>{a.text}</p><blockquote>“{a.quote}” <button className="link" onClick={() => s.go(`research/${a.noteId}`)}>{title(a.noteId)}</button></blockquote></div>)}{!!r.result.missing?.length && <p className="warn">자료에서 찾지 못한 것: {[r.result.missing].flat().join(", ")}</p>}{!r.result.answers.length && <p>고른 자료에는 답이 없습니다.</p>}{r.result.dropped > 0 && <p className="muted">자료에서 확인되지 않은 답 {r.result.dropped}개는 뺐습니다.</p>}<Basis run={r} /></section>}</>;
}
function Add() {
  const s = useSpace(), [busy, setBusy] = useState(false), open = (id: string) => { s.changed("note"); s.go(`research/${id}`); };
  return <><section className="panelbox"><h2><StickyNoteIcon />메모나 링크</h2><Form className="form" run={async (d) => { const link = d.url.trim(); open((await post(`/works/${s.workId}/notes`, { kind: link ? "link" : "memo", title: d.title, body: d.body, tags: split(d.tags), sources: link ? [{ url: link, title: d.title }] : [] })).id); }}><Field label="제목"><input name="title" required maxLength={300} /></Field><Field label="태그" hint="쉼표로 나눕니다."><input name="tags" /></Field><Field label="링크 주소(선택)" full><input name="url" type="url" placeholder="https://" /></Field><Field label="내용" full><textarea name="body" rows={6} maxLength={200000} /></Field><div className="full"><button className="btn main">저장</button></div></Form></section>
    <section className="panelbox"><h2><FileUpIcon />파일</h2><p className="muted">PDF, PNG, JPG, WEBP를 50MB까지 올릴 수 있습니다. PDF는 글을 뽑아 검색과 질문에 씁니다.</p><label className="btn filebtn" aria-busy={busy}><UploadIcon />{busy ? "올리는 중" : "파일 고르기"}<input type="file" disabled={busy} accept="application/pdf,image/png,image/jpeg,image/webp" onChange={async (e) => { const f = e.target.files?.[0]; if (!f) return; setBusy(true); try { const r = await api("POST", `/works/${s.workId}/notes/file?name=${encodeURIComponent(f.name)}`, undefined, { file: f }); if (!r.readable && f.type === "application/pdf") toast("PDF에서 글을 찾지 못했습니다. 스캔한 그림이면 검색되지 않습니다."); open(r.id); } catch (x) { oops(x); } setBusy(false); }} /></label></section></>;
}
function One({ id }: { id: string }) {
  const s = useSpace(), url = `/works/${s.workId}/notes/${id}`, n = useGet<Note>(url), [edit, setEdit] = useState(false), [ep, setEp] = useState<string | null>(null);
  if (!n.data) return <Loading error={n.error} retry={n.load} />;
  const d = n.data, save = async (x: Partial<Note>) => { await put(url, { title: d.title, body: d.body, tags: d.tags, links: d.links, ...x }); n.set(await get(url)); s.changed("note"); }, own = d.files.filter((f) => f.role === "attachment"), pics = d.files.filter((f) => f.role !== "attachment");
  return <><h2 className="big">{d.title}</h2><p className="muted">{KIND[d.kind]}{!!d.tags.length && `, ${d.tags.map((t) => `#${t}`).join(" ")}`}, {when(d.updatedAt)}</p><div className="row"><button className="btn" onClick={() => setEdit(!edit)}>{edit ? "고치기 취소" : "고치기"}</button><button className="btn" onClick={() => s.go(`image?note=${d.id}`)}><BrushIcon />이 자료로 그림 만들기</button><Act className="btn bad" run={async () => { if (!confirm(`‘${d.title}’ 자료를 지울까요? 되돌릴 수 없습니다.`)) return; await del(url); s.changed("note"); s.go("research"); }}><Trash2Icon />지우기</Act></div>
    {edit ? <section className="panelbox"><Form className="stack" run={async (f) => { await save({ title: f.title, body: f.body, tags: split(f.tags) }); setEdit(false); }}><Field label="제목"><input name="title" defaultValue={d.title} required maxLength={300} /></Field><Field label="태그"><input name="tags" defaultValue={d.tags.join(", ")} /></Field><Field label="내용"><textarea name="body" rows={16} defaultValue={d.body} maxLength={200000} /></Field><button className="btn main">저장</button></Form></section>
      : <section className="panelbox">{own.map((f) => <p key={f.id}>{f.mime.startsWith("image/") ? <img className="full" src={`/api/works/${s.workId}/files/${f.id}?w=1200`} alt={d.title} /> : <a className="btn" href={`/api/works/${s.workId}/files/${f.id}?download&name=${encodeURIComponent(d.title)}`}>PDF 내려받기 ({num(Math.ceil(f.size / 1024))}KB)</a>}</p>)}<div className="pre">{d.body.replace(/^## /gm, "") || (!own.length && !d.sources.length ? <span className="muted">내용 없음</span> : null)}</div><Sources list={d.sources} /></section>}
    <section className="panelbox"><h3><LinkIcon />이 자료를 쓰는 곳</h3>{d.links.map((l) => { const k = l.episodeId ?? l.entryId!, e = l.episodeId ? s.eps.get(k) : undefined, nm = e ? epName(e) : s.names.find((x) => x.id === k)?.name ?? "지운 항목"; return <div className="row between line" key={k}><button className="link" onClick={() => s.go(l.episodeId ? `write/${k}` : `bible/${k}`)}>{nm}</button><Act aria-label={`${nm} 연결 끊기`} run={() => save({ links: d.links.filter((x) => x !== l) })}><UnlinkIcon />연결 끊기</Act></div>; })}{!d.links.length && <p className="muted">연결한 회차나 설정이 없습니다.</p>}
      <div className="form"><Field label="회차에 연결"><EpSelect work={s.work} value={ep} set={async (v) => { setEp(null); if (v && !d.links.some((l) => l.episodeId === v)) await save({ links: [...d.links, { episodeId: v, entryId: null }] }).catch(oops); }} none="고르세요" /></Field><Field label="설정에 연결"><select value="" onChange={async (e) => { const v = e.target.value; if (v && !d.links.some((l) => l.entryId === v)) await save({ links: [...d.links, { episodeId: null, entryId: v }] }).catch(oops); }}><option value="">고르세요</option>{s.names.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field></div></section>
    {!!pics.length && <section><h3>연결한 그림</h3><div className="thumbs">{pics.map((f) => <button key={f.id} onClick={() => s.go(`image/${f.id}`)}><img src={`/api/works/${s.workId}/files/${f.id}?w=240`} alt={`${d.title} 그림`} /></button>)}</div></section>}</>;
}
