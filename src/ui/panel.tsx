"use client";
import { useEffect, useRef, useState } from "react";
import { del, get, patch, post } from "./api.ts";
import { Act, epName, Loading, oops, toast, useGet, useStored } from "./parts.tsx";
import { Basis, live, RunLive, pad, useCost, type Item, type P, type Run } from "./run.tsx";
import { costLine, most, Proposal } from "./proposal.tsx";
import { useSpace } from "./ctx.ts";
import { docText } from "../shared/doc.ts";
import { BookOpenIcon, CheckIcon, ClipboardListIcon, EyeIcon, LibraryIcon, LightbulbIcon, Maximize2Icon, MessageCircleIcon, Minimize2Icon, RefreshCwIcon, ScaleIcon, SendHorizontalIcon, ShieldCheckIcon, SparklesIcon, StickyNoteIcon, Trash2Icon, WandSparklesIcon } from "lucide-react";
import { KindIcon } from "./icons.tsx";

export type Seed = { id: string; title: string; status: string; planted: string | null; due: string | null; late: boolean };
type Tab = "talk" | "ref" | "chk";
const WRITE = ["draft", "continue", "revise", "ideas", "synopsis"];
export function Panel({ tab, setTab, wide, setWide, mine }: { tab: Tab; setTab: (t: Tab) => void; wide: boolean; setWide: (w: boolean) => void; mine: string[] }) {
  const s = useSpace(), e = s.ep ? s.eps.get(s.ep) : undefined;
  return <aside className="right" aria-label="AI와 참고"><div className="tabs"><div role="tablist" aria-label="오른쪽 창">{([["talk", "대화", MessageCircleIcon], ["ref", "참고", BookOpenIcon], ["chk", "점검", ShieldCheckIcon]] as const).map(([k, t, I], i, all) => <button key={k} role="tab" id={`tab-${k}`} aria-selected={tab === k} aria-controls="pane" tabIndex={tab === k ? 0 : -1} onClick={() => setTab(k)} onKeyDown={(ev) => { const d = ev.key === "ArrowRight" ? 1 : ev.key === "ArrowLeft" ? 2 : 0; if (d) { const n = all[(i + d) % 3][0]; setTab(n); document.getElementById(`tab-${n}`)?.focus(); } }}><I />{t}</button>)}</div><button className="end link widebtn" onClick={() => setWide(!wide)}>{wide ? <Minimize2Icon /> : <Maximize2Icon />}{wide ? "좁게 보기" : "넓게 보기"}</button></div>
    <div id="pane" role="tabpanel" aria-labelledby={`tab-${tab}`} className="pane">{tab === "talk" ? <Talk mine={mine} /> : tab === "ref" ? (e ? <Ref key={e.id} id={e.id} /> : <p className="talk muted">회차가 없습니다.</p>) : e ? <Check key={e.id} id={e.id} /> : <p className="talk muted">회차가 없습니다.</p>}</div></aside>;
}

type Msg = { id: string; role: "user" | "assistant"; text: string; segment: number; run?: { id: string; status: Run["status"]; modelName: string; cost: number | null; message: string | null; refs: Item[]; truncated: boolean; items: Item[]; partial: string }; proposals: P[] };
function Talk({ mine }: { mine: string[] }) {
  const s = useSpace(), base = `/works/${s.workId}`, chats = useGet<{ id: string; title: string }[]>(`${base}/chats`), [chat, setChat] = useStored<string | null>(`ui:chat:${s.workId}`, null), cur = chats.data?.some((c) => c.id === chat) ? chat : null, msgs = useGet<Msg[]>(cur ? `${base}/chats/${cur}` : null), [model, setModel] = useState(""), [text, setText] = useState(""), end = useRef<HTMLDivElement>(null), box = useRef<HTMLTextAreaElement>(null);
  const ep = s.view === "write" ? s.ep : null, e = s.ep ? s.eps.get(s.ep) : undefined, busy = !!msgs.data?.some((m) => m.run && live(m.run.status)), opt = s.options, group = opt?.groups.find((g: any) => g.id === "chat"), can = opt?.models.filter((m: any) => m.ready && m.groups.includes("chat")) ?? [], now = model || group?.model;
  const cost = useCost(s.workId, busy ? null : { task: "chat", chatId: cur ?? "", text: pad(text) || "가", ...(s.ep ? { episodeId: s.ep } : {}), ...(s.ask?.selection ? { selection: s.ask.selection } : {}), ...(model ? { model } : {}) });
  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [msgs.data?.length]);
  useEffect(() => { if (s.ask) box.current?.focus(); }, [s.ask]);
  const send = async (t: string) => {
    if (!t.trim() || busy) return; let id = cur; if (!id) { id = (await post(`${base}/chats`)).id as string; await chats.load(); setChat(id); }
    await post(`${base}/ai`, { task: "chat", chatId: id, text: t, ...(s.ep ? { episodeId: s.ep } : {}), ...(s.ask?.selection ? { selection: s.ask.selection } : {}), ...(model ? { model } : {}) });
    setText(""); s.setAsk(null); await chats.load(); if (id === cur) await msgs.load();
  };
  return <><div className="talk">
    {ep && <Drafts ep={ep} mine={mine} />}
    <div className="row chatpick"><select aria-label="대화 고르기" value={cur ?? ""} onChange={(ev) => setChat(ev.target.value || null)}><option value="">새 대화</option>{chats.data?.map((c) => <option key={c.id} value={c.id}>{c.title || "제목 없음"}</option>)}</select>{cur && <Act run={async () => { if (!confirm("이 대화를 지울까요? 되돌릴 수 없습니다.")) return; await del(`${base}/chats/${cur}`); setChat(null); await chats.load(); }}><Trash2Icon />지우기</Act>}</div>
    {!cur && <p className="muted">원고에서 문장을 고르거나 아래에 물어보세요. 필요한 회차와 설정을 찾아 읽고 답합니다. 답만으로 원고나 설정이 바뀌지 않습니다.</p>}
    {msgs.data?.map((m) => <div key={m.id}>{m.role === "user" ? <><p className="ask pre">{m.text}</p>{m.run && (live(m.run.status) ? <RunLive work={s.workId} id={m.run.id} done={() => void msgs.load()} /> : m.run.status !== "succeeded" && <div className="warn"><p>{m.run.status === "cancelled" ? "취소했습니다." : m.run.message}</p>{m.run.partial && <p className="sug pre">{m.run.partial}</p>}<Act run={() => send(m.text)}><RefreshCwIcon />다시 요청</Act></div>)}</>
      : <><div className="answer pre"><span className="tile" data-sec="ai" aria-hidden><SparklesIcon /></span>{m.text}{m.run?.truncated && <b className="secret"> (길어서 중간에 잘렸습니다)</b>}</div>{m.proposals.filter((p) => p.status === "pending").map((p) => <Proposal key={p.id} p={p} done={() => void msgs.load()} />)}{m.proposals.filter((p) => p.status !== "pending").map((p) => <p key={p.id} className="muted">제안을 {p.status === "rejected" ? "거절했습니다" : "수락했습니다"}.</p>)}
        <div className="row"><Act className="link" run={async () => { await post(`${base}/notes`, { title: m.text.replace(/\s+/g, " ").slice(0, 40), body: m.text, tags: ["대화"] }); toast("자료함에 메모로 저장했습니다."); }}>자료함에 저장</Act></div>{m.run && <Basis run={m.run} />}</>}</div>)}
    <div ref={end} /></div>
    <form className="say" onSubmit={(ev) => { ev.preventDefault(); send(text).catch(oops); }}>{s.ask?.selection && <p className="sel"><span>고른 문장: {s.ask.selection.slice(0, 80)}{s.ask.selection.length > 80 && "…"}</span><button type="button" className="link" onClick={() => s.setAsk(null)}>빼기</button></p>}
      <textarea ref={box} rows={2} aria-label="AI에게 요청" placeholder={e ? `${epName(e)}을 보며 묻기` : "작품에 대해 묻기"} value={text} maxLength={20000} onChange={(ev) => setText(ev.target.value)} onKeyDown={(ev) => { if (ev.key === "Enter" && !ev.shiftKey && !ev.nativeEvent.isComposing) { ev.preventDefault(); send(text).catch(oops); } }} /><button className="btn main" disabled={busy}><SendHorizontalIcon />보내기</button>
      {opt && <select className="model" aria-label="대화에 쓸 모델" value={now} onChange={(ev) => setModel(ev.target.value)}>{!can.some((m: any) => m.id === now) && <option value={now}>{opt.models.find((m: any) => m.id === now)?.name ?? group?.modelName} (쓸 수 없음)</option>}{can.map((m: any) => <option key={m.id} value={m.id}>{m.name}</option>)}</select>}{cost && <p className="muted">{cost.error ?? most(cost.reserve, cost.provider)}</p>}</form></>;
}

/** 원고에 대한 요청과 아직 고르지 않은 제안. 새로고침해도 서버에서 다시 찾는다. */
function Drafts({ ep, mine }: { ep: string; mine: string[] }) {
  const s = useSpace(), runs = useGet<Run[]>(`/works/${s.workId}/runs?episode=${ep}`), props = useGet<P[]>(`/works/${s.workId}/proposals?status=pending&episode=${ep}`), [hide, setHide] = useStored<string[]>("ui:hide", []);
  const load = () => { void runs.load(); void props.load(); };
  useEffect(load, [mine.length, s.tick.open, s.tick.check]);
  const list = (runs.data ?? []).filter((r) => WRITE.includes(r.task)), byRun = Map.groupBy(props.data ?? [], (p) => p.runId), firstIdeas = list.find((r) => r.task === "ideas" && r.status === "succeeded")?.id;
  useEffect(() => { s.editor.current?.mark((props.data ?? []).filter((p) => p.kind === "episode" && p.original && byRun.has(p.runId) && list.some((r) => r.id === p.runId)).map((p) => ({ quote: p.original, cls: "t" }))); return () => s.editor.current?.mark([]); }, [props.data, runs.data]);
  // 창을 닫아도 들어갈 자리 표시는 원고에 남긴다.
  useEffect(() => { if (props.data && runs.data) s.editor.current?.slots((props.data ?? []).flatMap((p) => { const r = list.find((x) => x.id === p.runId); return p.kind === "episode" && !p.original && r ? [{ p, label: `${r.taskName} 제안이 들어갈 자리` }] : []; })); }, [props.data, runs.data]);
  const drop = (id: string) => setHide([id, ...hide].slice(0, 100));
  return <>{list.map((r) => { const ps = byRun.get(r.id);
    if (live(r.status)) return <RunLive key={r.id} work={s.workId} id={r.id} done={load} />;
    if (r.status !== "succeeded") return mine.includes(r.id) && !hide.includes(r.id) ? <div key={r.id}><RunLive work={s.workId} id={r.id} /><button className="link" onClick={() => drop(r.id)}>닫기</button></div> : null;
    if (ps?.length) return <div key={r.id}>{r.result?.truncated && <p className="secret">길어서 중간에 잘린 제안입니다.</p>}{ps.map((p) => <Proposal key={p.id} p={p} run={r} done={load} />)}</div>;
    return r.id === firstIdeas && !hide.includes(r.id) ? <Ideas key={r.id} r={r} drop={() => drop(r.id)} /> : null; })}</>;
}
function Ideas({ r, drop }: { r: Run; drop: () => void }) {
  const s = useSpace();
  return <article className="prop" aria-label="아이디어 후보"><h3><LightbulbIcon />아이디어 후보</h3><ul className="ideas">{r.result.ideas?.map((i: any, n: number) => <li key={n}><b>{i.title}</b><p>{i.body}</p>{i.risk && <p className="muted">조심할 점: {i.risk}</p>}<div className="row"><Act className="link" run={async () => { await navigator.clipboard.writeText(i.body); toast("복사했습니다."); }}>복사</Act><Act className="link" run={async () => { const e = await get(`/works/${s.workId}/episodes/${r.episodeId}`); await patch(`/works/${s.workId}/episodes/${r.episodeId}`, { outline: [...e.outline, `${i.title}: ${i.body}`] }); s.changed("plot"); toast("이 회차의 장면 계획에 더했습니다."); }}>장면 계획에 추가</Act></div></li>)}</ul><Basis run={r} /><button className="link" onClick={drop}>닫기</button></article>;
}

/** 이 회차를 쓸 때 잊으면 안 되는 것: 장면 계획, 회수할 복선, 앞 회차의 끝 */
function Now({ id }: { id: string }) {
  const s = useSpace(), ids = [...s.eps.keys()], before = ids[ids.indexOf(id) - 1], base = `/works/${s.workId}`, e = useGet(`${base}/episodes/${id}`), prev = useGet(before ? `${base}/episodes/${before}` : null), seeds = useGet<Seed[]>(`${base}/foreshadows`);
  useEffect(() => { void e.load(); void prev.load(); void seeds.load(); }, [s.tick.open, s.tick.plot, s.tick.foreshadow, s.tick.summary, s.tick.episode]);
  const no = (x: string | null) => (x ? s.eps.get(x)?.no : undefined), open = (seeds.data ?? []).filter((f) => f.status === "planned" || f.status === "planted"), late = open.filter((f) => f.late), due = open.filter((f) => f.due === id && !f.late), plant = open.filter((f) => f.planted === id && f.status === "planned"), end = prev.data && docText(prev.data.doc).trim().split("\n").at(-1)!;
  if (!e.data) return null;
  return <section className="ref" aria-label="이번 회차"><div className="row between"><h3><ClipboardListIcon />이번 회차</h3><button className="link" onClick={() => s.go("plot")}>플롯과 복선</button></div>
    {e.data.outline.length ? <ol>{e.data.outline.map((o: string, i: number) => <li key={i}>{o}</li>)}</ol> : <p className="muted">장면 계획이 없습니다.</p>}
    {!!(late.length + due.length + plant.length) && <ul className="plain">{late.map((f) => <li key={f.id} className="secret">늦은 복선: {f.title}{no(f.due) && ` (${no(f.due)}화에서 회수할 예정이었음)`}</li>)}{due.map((f) => <li key={f.id}>회수할 복선: {f.title}</li>)}{plant.map((f) => <li key={f.id}>심을 복선: {f.title}</li>)}</ul>}
    {prev.data && <details open><summary>{prev.data.no}화 줄거리{prev.data.stale && " (그 뒤에 원고를 고침)"}</summary><p className="pre">{prev.data.summary || <span className="muted">정리한 줄거리가 없습니다.</span>}</p>{end && <p className="muted">끝부분: “{end.length > 120 ? `…${end.slice(-120)}` : end}”</p>}</details>}</section>;
}
function Ref({ id }: { id: string }) {
  const s = useSpace(), r = useGet<{ episode: { no: number; title: string }; entries: any[] }>(`/works/${s.workId}/episodes/${id}/reference`), b = useGet<{ exclusions: { episode: string; entry: string }[] }>(`/works/${s.workId}/bible`), notes = useGet<any[]>(`/works/${s.workId}/notes`), [memos, setMemos] = useState<{ id: string; text: string; quote: string }[]>([]);
  useEffect(() => { void r.load(); }, [s.tick.saved, s.tick.bible, s.tick.episode]);
  useEffect(() => { setMemos(s.editor.current?.memos() ?? []); }, [s.tick.memo, s.tick.open, s.tick.saved]);
  const flip = async (entryId: string, excluded: boolean) => { await post(`/works/${s.workId}/episodes/${id}/exclusions`, { entryId, excluded }); await Promise.all([r.load(), b.load()]); }, off = b.data?.exclusions.filter((x) => x.episode === id) ?? [], linked = notes.data?.filter((n) => n.links.some((l: any) => l.episodeId === id)) ?? [];
  if (!r.data) return <div className="talk"><Loading error={r.error} /></div>;
  const rules = r.data.entries.filter((e) => e.kind === "rule"), rest = r.data.entries.filter((e) => e.kind !== "rule");
  return <div className="talk"><Now id={id} /><p className="muted">{r.data.episode.no}화에 나온 설정입니다. 이 회차 시점의 내용만 보여 줍니다. AI를 쓰지 않습니다.</p>
    {!rest.length && <p className="muted">설정집에 있는 이름이 아직 나오지 않았습니다.</p>}
    {rest.map((e) => <section className="ref" key={e.id}><h3><KindIcon k={e.kind} /><button className="link" onClick={() => s.go(`bible/${e.id}`)}>{e.name}</button>{e.hidden && <b className="secret"> 독자에게 비밀</b>}</h3>{e.description && <p className="pre">{e.description}</p>}{!!e.facts.length && <ul className="plain">{e.facts.map((f: any) => <li key={f.id}>{f.body}{f.secret && <b className="secret"> (비밀)</b>}</li>)}</ul>}{(e.appearance || e.look) && <p className="muted">{e.appearance}{e.look && ` 지금 모습: ${e.look.name}${e.look.detail ? `, ${e.look.detail}` : ""}`}</p>}{e.mentioned && <Act className="link" run={() => flip(e.id, true)}>이 회차에서는 다른 뜻</Act>}</section>)}
    {!!rules.length && <section className="ref"><h3><ScaleIcon />지켜야 할 세계 규칙</h3><ul className="plain">{rules.map((e) => <li key={e.id}><button className="link" onClick={() => s.go(`bible/${e.id}`)}>{e.name}</button> {e.description}</li>)}</ul></section>}
    {!!linked.length && <section className="ref"><h3><LibraryIcon />연결한 자료</h3><ul className="plain">{linked.map((n) => <li key={n.id}><button className="link" onClick={() => s.go(`research/${n.id}`)}>{n.title}</button></li>)}</ul></section>}
    {!!memos.length && <section className="ref"><h3><StickyNoteIcon />메모</h3><ul className="plain">{memos.map((m) => <li key={m.id}><button className="link" onClick={() => s.editor.current?.find(m.quote)}>{m.quote.slice(0, 30)}</button> {m.text}</li>)}</ul></section>}
    {!!off.length && <details><summary>뺀 이름 {off.length}개</summary><ul className="plain">{off.map((x) => <li key={x.entry}>{s.names.find((n) => n.id === x.entry)?.name} <Act className="link" run={() => flip(x.entry, false)}>다시 넣기</Act></li>)}</ul></details>}</div>;
}

type Finding = { id: string; quote: string; evidence: string; reason: string; status: string; note: string; entryId: string | null; entryName: string | null; source: string | null; sourceId: string | null; at: number; stale: boolean };
const DONE: Record<string, string> = { text_fixed: "원고를 고침", bible_fixed: "설정을 고침", intended: "의도한 것" };
function Check({ id }: { id: string }) {
  const s = useSpace(), e = s.eps.get(id)!, f = useGet<Finding[]>(`/works/${s.workId}/episodes/${id}/findings`), runs = useGet<Run[]>(`/works/${s.workId}/runs?episode=${id}`), [est, setEst] = useState<any>(), [fixing, setFixing] = useState<Record<string, "text_fixed" | "bible_fixed">>({}), [why, setWhy] = useState<string>();
  const load = () => { void f.load(); void runs.load(); }, last = runs.data?.find((r) => r.task === "check"), rev = runs.data?.find((r) => r.task === "review"), open = f.data?.filter((x) => x.status === "open") ?? [], closed = f.data?.filter((x) => x.status !== "open") ?? [], here = s.editor.current?.episodeId === id;
  useEffect(() => { post(`/works/${s.workId}/ai/estimate`, { task: "check", episodeId: id }).then(setEst, (x) => setEst({ error: x.message })); }, [id, s.workId, e.version]);
  useEffect(() => { s.editor.current?.mark(open.map((x) => ({ quote: x.quote, cls: "bad" }))); return () => s.editor.current?.mark([]); }, [f.data, s.tick.open]);
  const review = useCost(s.workId, { task: "review", episodeId: id });
  const begin = async (task: string) => { await s.editor.current?.flush(); await post(`/works/${s.workId}/ai`, { task, episodeId: id }); load(); }, set = async (x: Finding, status: string, note = "") => { await post(`/works/${s.workId}/findings/${x.id}`, { status, note }); setWhy(undefined); await f.load(); };
  const fix = async (x: Finding) => { if (!here) { s.go(`write/${id}?find=${encodeURIComponent(x.quote)}`); return; } const h = s.editor.current!, version = await h.flush(); if (!h.find(x.quote)) return; const r = h.range(); setFixing({ ...fixing, [x.id]: "text_fixed" }); await s.startRun({ task: "revise", episodeId: id, version, from: r.from, to: r.to, mode: "fix", instruction: `다음과 어긋나지 않게 고친다. ${x.evidence} ${x.reason}`.slice(0, 4000) }); };
  return <div className="talk"><p>이 회차를 세계 규칙, 등장 설정, 연표, 이전 회차와 비교합니다.</p><p className="muted">{est?.error ?? costLine(est)}</p>
    {last && live(last.status) ? <RunLive work={s.workId} id={last.id} done={load} quiet /> : <Act className="btn main" run={() => begin("check")}><ShieldCheckIcon />{e.no}화 {last ? "다시 " : ""}점검하기</Act>}
    {last && (last.status === "failed" || last.status === "cancelled") && <p className="secret" role="alert">{last.message ?? "취소했습니다."}</p>}
    {open.map((x) => <article className="warn" key={x.id} aria-label="어긋난 곳"><h3>{x.reason}</h3><dl><dt>원고</dt><dd>{x.quote}</dd><dt>{x.entryId ? "설정" : "앞 회차"}</dt><dd>{x.entryName ?? x.source}: {x.evidence}</dd></dl>{x.stale && <p className="muted">점검한 뒤에 원고를 고쳤습니다.{x.at < 0 && " 이 문장은 이제 없습니다."}</p>}
      <div className="row"><Act className="btn main" run={() => fix(x)}><WandSparklesIcon />원고 고치기</Act><button className="btn" onClick={() => { setFixing({ ...fixing, [x.id]: "bible_fixed" }); s.go(x.entryId ? `bible/${x.entryId}` : `write/${x.sourceId}?find=${encodeURIComponent(x.evidence)}`); }}>{x.entryId ? "설정 고치기" : "앞 회차 보기"}</button><button className="btn" onClick={() => setWhy(why === x.id ? undefined : x.id)}>의도한 것</button><Act run={() => set(x, fixing[x.id] ?? (x.stale ? "text_fixed" : "bible_fixed"))}><CheckIcon />고쳤음</Act></div>
      {why === x.id && <form className="row" onSubmit={(ev) => { ev.preventDefault(); set(x, "intended", String(new FormData(ev.currentTarget).get("note"))).catch(oops); }}><input name="note" aria-label="의도한 이유" placeholder="이유(선택). 예: 린의 거짓말" autoFocus /><button className="btn main">다시 알리지 않기</button></form>}</article>)}
    {last?.status === "succeeded" && !open.length && <div className="warn ok"><p>남은 충돌이 없습니다.</p></div>}
    {last?.status === "succeeded" && <details className="basis"><summary>점검한 범위</summary><p>AI가 모든 충돌을 찾지는 못할 수 있습니다.{last.result?.dropped ? ` 근거를 확인할 수 없는 ${last.result.dropped}건은 뺐습니다.` : ""}</p><ul className="plain">{last.result?.scope?.map((i: Item, n: number) => <li key={n}>{i.label}{!i.included && ` (빠짐${i.reason ? `: ${i.reason}` : ""})`}</li>)}</ul></details>}
    {!!closed.length && <details><summary>처리한 것 {closed.length}개</summary><ul className="plain">{closed.map((x) => <li key={x.id}>{DONE[x.status]}: {x.quote}{x.note && ` (${x.note})`} <Act className="link" run={() => set(x, "open")}>다시 열기</Act></li>)}</ul></details>}
    <hr /><h3><EyeIcon />독자 관점 검토</h3><p className="muted">몰입, 속도, 회차 끝의 궁금증을 근거 문장과 함께 봅니다. {review?.error ?? costLine(review as any)}</p>
    {rev && live(rev.status) ? <RunLive work={s.workId} id={rev.id} done={load} quiet /> : <Act run={() => begin("review")}><EyeIcon />독자의 눈으로 보기</Act>}
    {rev && rev.status === "failed" && <p className="secret" role="alert">{rev.message}</p>}
    {rev?.status === "succeeded" && <section className="ref" aria-label="검토 결과">{rev.result.aspects?.map((a: any) => <div key={a.aspect}><h3>{a.aspect}: {a.level}</h3><p>{a.comment}</p>{a.quotes.map((q: string, n: number) => <p key={n}><button className="link" onClick={() => (here ? s.editor.current?.find(q) : s.go(`write/${id}?find=${encodeURIComponent(q)}`))}>“{q}”</button></p>)}</div>)}<h3>하나만 고친다면</h3><p>{rev.result.first_fix}</p><Basis run={rev} /></section>}
  </div>;
}
