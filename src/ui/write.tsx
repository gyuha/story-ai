"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { EditorContent, useEditor, type Editor } from "@tiptap/react";
import { ApiError, get, num, patch, post, put, when } from "./api.ts";
import { Act, Dialog, Diff, Field, Form, Loading, oops, toast, STATUS } from "./parts.tsx";
import { applyDoc, extensions, refreshNames, setSpots, text, toOff, toPos } from "./editor.ts";
import { draftStore, holdTab, orphans, Saver, type SaveState, type Theirs } from "./saver.ts";
import { cleanDoc, count, docText, type Doc } from "../shared/doc.ts";
import { useSpace } from "./ctx.ts";

type View = { id: string; title: string; no: number; status: keyof typeof STATUS; version: number; doc: Doc };
const SAY: Record<SaveState, string> = { saved: "저장됨", dirty: "저장 대기", saving: "저장 중", offline: "연결 끊김. 이 브라우저에 보관 중", conflict: "다른 곳에서 고친 글이 있음", signed_out: "로그인이 끊김. 이 브라우저에 보관 중", error: "저장 실패" };

export function Write({ id }: { id: string }) {
  const { data, error, load } = useLoad(id);
  if (!data) return <div className="scroll"><Loading error={error} retry={load} /></div>;
  return <Sheet key={data.key} v={data.v} start={data.start} reload={load} />;
}
type Start = { doc: Doc; from?: "draft"; conflict?: { mine: Doc; theirs: Theirs } };
/** 원고와 함께, 닫힌 탭이 남긴 저장 안 된 글을 찾아 이어 붙인다. */
function useLoad(id: string) {
  const { workId } = useSpace(), [s, set] = useState<{ data?: { key: string; v: View; start: Start }; error?: ApiError }>({});
  const load = useCallback(async () => {
    try {
      holdTab(); const v = await get<View>(`/works/${workId}/episodes/${id}`), mine = JSON.stringify(v.doc), left = (await orphans(id)).filter((d) => { const same = JSON.stringify(cleanDoc(d.doc)) === mine; if (same) localStorage.removeItem(d.key); return !same; }), [d, ...old] = left; let start: Start = { doc: v.doc };
      for (const o of old) await post(`/works/${workId}/episodes/${id}/conflict`, { keep: "theirs", version: v.version, doc: o.doc }).then(() => localStorage.removeItem(o.key), () => {});
      if (d) { localStorage.removeItem(d.key); draftStore(id).set(d); start = d.base === v.version ? { doc: d.doc, from: "draft" } : { doc: d.doc, conflict: { mine: d.doc, theirs: { version: v.version, doc: v.doc } } }; }
      set({ data: { key: `${id}:${v.version}:${Date.now()}`, v, start } });
    } catch (e) { set({ error: e as ApiError }); }
  }, [workId, id]);
  useEffect(() => { set({}); void load(); }, [load]); return { ...s, load };
}

function Sheet({ v, start, reload }: { v: View; start: Start; reload: () => void }) {
  const s = useSpace(), change = useRef(s.changed), names = useRef(s.names), live = useRef<{ saver: Saver; editor: Editor }>(null), [state, setState] = useState<{ s: SaveState; m?: string }>({ s: "saved" }), [status, setStatus] = useState(v.status), [clash, setClash] = useState(start.conflict), [open, setOpen] = useState<"" | "history">("");
  const [sel, setSel] = useState<{ top: number; left: number; from: number; to: number; text: string } | null>(null), [memo, setMemo] = useState<{ id: string; text: string; from: number; to: number; fresh: boolean } | null>(null), [n, setN] = useState(() => count(docText(start.doc))), scroll = useRef<HTMLDivElement>(null), tool = useRef<HTMLDivElement>(null), caret = useRef<number | null>(null), timer = useRef<ReturnType<typeof setTimeout>>(undefined), url = `/works/${s.workId}/episodes/${v.id}`;
  const pickSel = (ed: Editor) => {
    const { from, to, empty } = ed.state.selection, a = toOff(ed.state.doc, from), b = toOff(ed.state.doc, to); if (ed.isFocused) caret.current = b;
    if (empty) { setSel((o) => (o ? null : o)); return; }
    const box = scroll.current!.getBoundingClientRect(), c = ed.view.coordsAtPos(from), t = text(ed.state.doc).slice(a, b); if (!t.trim()) return setSel(null);
    setSel({ from: a, to: b, text: t, top: c.top - box.top + scroll.current!.scrollTop, left: Math.max(8, Math.min(c.left - box.left, box.width - 420)) });
  };
  const editor = useEditor({
    immediatelyRender: false, shouldRerenderOnTransaction: false, extensions: extensions(() => names.current), content: start.doc,
    editorProps: { attributes: { class: "prose", role: "textbox", "aria-multiline": "true", "aria-label": `${v.no}화 본문`, spellcheck: "false" },
      handleClickOn: (view, pos, _n, _p, e) => { const el = (e.target as HTMLElement).closest?.("[data-memo]"); if (!el) return false; const m = view.state.doc.resolve(pos).marks().find((x) => x.type.name === "memo") ?? view.state.doc.nodeAt(pos)?.marks.find((x) => x.type.name === "memo"); if (m) openMemo(m.attrs.id); return false; } },
    onUpdate: ({ editor: e, transaction: t }) => { if (!t.getMeta("remote")) live.current?.saver.change(); clearTimeout(timer.current); timer.current = setTimeout(() => setN(count(text(e.state.doc))), 60); },
    onSelectionUpdate: ({ editor: e }) => pickSel(e),
  });
  const openMemo = (mid: string) => { const e = live.current?.editor; if (!e) return; let f = -1, t = -1, body = ""; e.state.doc.descendants((x, p) => { const m = x.marks.find((k) => k.type.name === "memo" && k.attrs.id === mid); if (m) { if (f < 0) f = p; t = p + x.nodeSize; body = m.attrs.text; } }); if (f >= 0) setMemo({ id: mid, text: body, from: f, to: t, fresh: false }); };
  useEffect(() => { names.current = s.names; if (editor?.view) refreshNames(editor.view); }, [s.names, editor]);
  useEffect(() => {
    if (!editor) return;
    const saver = new Saver({ version: v.version, doc: v.doc, read: () => editor.getJSON() as Doc, store: draftStore(v.id), put: (version, doc) => put(url, { version, doc }), on: (x, m) => setState({ s: x, m }), saved: (r) => { setStatus(r.status as View["status"]); change.current("saved"); }, conflict: (mine, theirs) => setClash({ mine, theirs }) });
    live.current = { saver, editor }; if (start.from) { saver.change(); saver.now(); toast("저장되지 않았던 글을 되살렸습니다."); }
    const find = (q: string) => { const t = text(editor.state.doc), i = t.indexOf(q); return i < 0 ? null : { from: i, to: i + q.length }; };
    s.editor.current = {
      episodeId: v.id, flush: () => saver.flush(),
      change: async (f) => { const version = await saver.flush(); editor.setEditable(false, false); try { const r = await f(version); if (r.doc) { applyDoc(editor.view, r.doc); saver.adopt(r.version!, r.doc); setN(count(docText(r.doc))); } return r; } finally { editor.setEditable(true, false); } },
      range: () => { const a = editor.state.selection; if (a.empty && caret.current === null) return null; const from = toOff(editor.state.doc, a.from), to = toOff(editor.state.doc, a.to); return { from, to, text: text(editor.state.doc).slice(from, to) }; },
      find: (q) => { const r = find(q); if (!r) { toast("원고에서 그 문장을 찾지 못했습니다. 이미 고쳤을 수 있습니다."); return false; } const from = toPos(editor.state.doc, r.from), to = toPos(editor.state.doc, r.to); editor.chain().setTextSelection({ from, to }).focus().run(); editor.view.domAtPos(from).node.parentElement?.scrollIntoView({ block: "center" }); return true; },
      mark: (l) => setSpots(editor.view, l.flatMap((x) => { const r = find(x.quote); return r ? [{ ...r, cls: x.cls }] : []; })),
      memos: () => { const out = new Map<string, { id: string; text: string; quote: string }>(); editor.state.doc.descendants((x) => { for (const m of x.marks) if (m.type.name === "memo") { const o = out.get(m.attrs.id); out.set(m.attrs.id, { id: m.attrs.id, text: m.attrs.text, quote: (o?.quote ?? "") + (x.text ?? "") }); } }); return [...out.values()]; },
    };
    const q = new URLSearchParams(location.search).get("find"); if (q) { history.replaceState(history.state, "", location.pathname); s.editor.current.find(q); }
    s.changed("open");
    const on = () => saver.now(), hide = () => { if (document.visibilityState === "hidden") { saver.stashNow(); saver.now(); } }, bye = () => saver.stashNow();
    addEventListener("online", on); document.addEventListener("visibilitychange", hide); addEventListener("pagehide", bye);
    return () => { removeEventListener("online", on); document.removeEventListener("visibilitychange", hide); removeEventListener("pagehide", bye); saver.stop(); s.editor.current = null; live.current = null; };
  }, [editor]);

  const target = async (f: (version: number) => object, wide?: boolean) => { try { const version = await live.current!.saver.flush(); await s.startRun(f(version), wide); } catch (e) { oops(e); } };
  const revise = (mode: string, instruction = "") => { if (!sel) return; setSel(null); void target((version) => ({ task: "revise", episodeId: v.id, version, from: sel.from, to: sel.to, mode, instruction })); };
  const goal = s.work.profile.goal, bad = !["saved", "dirty", "saving"].includes(state.s);
  return <>
    <header className="sub"><span role="status" className={bad ? "secret" : "muted"} data-state={state.s}>{SAY[state.s]}{state.s === "error" && state.m ? `: ${state.m}` : ""}</span>{state.s === "signed_out" && <a className="link" href="/login" target="_blank" rel="noreferrer">새 탭에서 로그인</a>}
      <span className="muted" data-count={n.all}>{num(n.all)}{goal ? ` / ${num(goal)}` : ""}자{goal ? ` (${Math.floor((n.all / goal) * 100)}%)` : ""}<span className="opt">, 공백 제외 {num(n.noSpace)}자</span></span><span className="muted opt">{STATUS[status]}</span>
      <span className="end row"><button className="btn" onClick={() => setOpen("history")}>이력</button><button className="btn opt" onClick={() => s.panel("chk")}>일관성 점검</button><button className="btn" onClick={async () => { try { await live.current?.saver.flush(); s.go(`finish/${v.id}`); } catch (e) { oops(e); } }}>회차 완료</button></span></header>
    <div className="scroll" ref={scroll}><article className="sheet">
      <Title v={v} />
      <EditorContent editor={editor} />
      {sel && <div className="tool" ref={tool} role="toolbar" aria-label="고른 문장" style={{ top: sel.top, left: sel.left }}><Tools revise={revise} memo={() => { const e = live.current!.editor, { from, to } = e.state.selection; setMemo({ id: crypto.randomUUID(), text: "", from, to, fresh: true }); setSel(null); }} ask={() => { s.setAsk({ selection: sel.text }); s.panel("talk"); setSel(null); }} /></div>}
      <More at={() => caret.current ?? n.all} run={(b, wide) => target((version) => ({ episodeId: v.id, version, at: Math.min(caret.current ?? Infinity, text(live.current!.editor.state.doc).length), ...b }), wide)} />
    </article></div>
    {open === "history" && <History url={url} now={() => live.current!.editor.getJSON() as Doc} close={() => setOpen("")} restore={(rev) => s.editor.current!.change((version) => post(`${url}/revisions/${rev}/restore`, { version }))} keep={async () => { await live.current!.saver.flush(); await post(`${url}/revisions`); }} />}
    {clash && <Conflict {...clash} pick={async (keep) => { const mine = live.current!.editor.getJSON() as Doc; const r = await post(`${url}/conflict`, { keep, version: clash.theirs.version, doc: mine }).catch((e: ApiError) => { if (e.code === "conflict") { setClash({ mine, theirs: { version: e.data.version, doc: e.data.doc } }); } throw e; }); applyDoc(live.current!.editor.view, r.doc); live.current!.saver.adopt(r.version, r.doc); setClash(undefined); toast("고르지 않은 글은 이력에 남겼습니다."); }} />}
    {memo && <Dialog title={memo.fresh ? "메모 달기" : "메모"} close={() => setMemo(null)}><Form className="stack" run={(d) => { const e = live.current!.editor, t = e.schema.marks.memo; e.view.dispatch(e.state.tr.addMark(memo.from, memo.to, t.create({ id: memo.id, text: d.text.normalize("NFC") }))); setMemo(null); s.changed("memo"); }}><Field label="내용" hint="원고에만 붙고 내보낸 파일에는 들어가지 않습니다."><textarea name="text" rows={4} defaultValue={memo.text} maxLength={5000} required autoFocus /></Field>
      <div className="row"><button className="btn main">저장</button>{!memo.fresh && <button type="button" className="btn" onClick={() => { const e = live.current!.editor; e.view.dispatch(e.state.tr.removeMark(memo.from, memo.to, e.schema.marks.memo)); setMemo(null); s.changed("memo"); }}>메모 지우기</button>}</div></Form></Dialog>}
  </>;
}
function Title({ v }: { v: View }) {
  const s = useSpace(), [t, set] = useState(v.title);
  return <h1><span className="no">{v.no}화</span><input aria-label="회차 제목" value={t} maxLength={200} onChange={(e) => set(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) e.currentTarget.blur(); }} onBlur={async () => { const n = t.trim(); if (!n) return set(v.title); if (n !== v.title) try { await patch(`/works/${s.workId}/episodes/${v.id}`, { title: n }); await s.reload(); } catch (e) { oops(e); } }} /></h1>;
}
function Tools({ revise, memo, ask }: { revise: (mode: string, instruction?: string) => void; memo: () => void; ask: () => void }) {
  const [want, set] = useState<"" | "tone" | "fix">("");
  if (want) return <form className="row" onSubmit={(e) => { e.preventDefault(); const t = new FormData(e.currentTarget).get("t") as string; if (t.trim()) { revise(want, t); set(""); } }}><input name="t" autoFocus aria-label={want === "tone" ? "바꿀 어조" : "요청할 내용"} placeholder={want === "tone" ? "예: 더 차갑고 짧게" : "예: 시선을 황제 쪽으로"} maxLength={4000} /><button>요청</button><button type="button" onClick={() => set("")}>취소</button></form>;
  return <><button onClick={() => revise("fix")}>다듬기</button><button onClick={() => revise("expand")}>늘리기</button><button onClick={() => revise("shrink")}>줄이기</button><button onClick={() => set("tone")}>어조 바꾸기</button><button onClick={() => set("fix")}>직접 요청</button><button onClick={ask}>대화에 붙이기</button><button onClick={memo}>메모</button></>;
}
function More({ run }: { at: () => number; run: (b: object, wide: boolean) => void }) {
  const [chars, setChars] = useState(1000), [t, setT] = useState("");
  return <section className="cont" aria-label="이어서 쓰기"><div className="row"><button className="btn" onClick={() => run({ task: "continue", chars, instruction: t }, false)}>커서 뒤로 이어쓰기</button><button className="btn" onClick={() => run({ task: "draft", chars, instruction: t }, true)}>장면 초안</button>
    <select aria-label="분량" value={chars} onChange={(e) => setChars(Number(e.target.value))}>{[300, 1000, 2000, 5000].map((c) => <option key={c} value={c}>{num(c)}자쯤</option>)}</select></div>
    <input aria-label="요청 사항" placeholder="요청 사항(선택). 예: 린이 거짓말을 들키게" value={t} maxLength={4000} onChange={(e) => setT(e.target.value)} />
    <div className="row"><span className="muted">아이디어</span>{["전개", "대사", "이름", "제목"].map((k) => <button key={k} className="btn" onClick={() => run({ task: "ideas", kind: k, instruction: t }, false)}>{k}</button>)}</div></section>;
}
const WHY: Record<string, string> = { interval: "자동 저장", manual: "직접 남김", before_ai: "AI 제안 수락 전", before_restore: "복원 전", before_replace: "바꾸기 전", conflict: "충돌 때 고르지 않은 글" };
function History({ url, now, close, restore, keep }: { url: string; now: () => Doc; close: () => void; restore: (rev: string) => Promise<unknown>; keep: () => Promise<void> }) {
  const [list, set] = useState<{ id: string; reason: string; at: number; chars: number }[]>(), [cur, setCur] = useState<{ id: string; at: number; doc: Doc }>(), load = useCallback(() => get(`${url}/revisions`).then(set, oops), [url]);
  useEffect(() => { void load(); }, [load]);
  return <Dialog title="수정 이력" wide close={close}><div className="hist"><div><Act run={async () => { await keep(); await load(); toast("지금 원고를 이력에 남겼습니다."); }}>지금 원고 남기기</Act>
    {!list ? <Loading /> : !list.length ? <p className="muted">아직 이력이 없습니다. 10분마다, 그리고 AI 제안을 수락하거나 복원하기 직전에 남습니다.</p> : <ul className="pick">{list.map((r) => <li key={r.id}><button aria-current={cur?.id === r.id || undefined} onClick={() => get(`${url}/revisions/${r.id}`).then(setCur, oops)}>{when(r.at)}<br /><span className="muted">{WHY[r.reason]}, {num(r.chars)}자</span></button></li>)}</ul>}</div>
    <div>{cur ? <><div className="row between"><p>{when(cur.at)}의 원고와 지금 원고의 차이입니다. <del>지금은 없는 글</del>, <ins>그 뒤에 쓴 글</ins></p><Act className="btn main" run={async () => { await restore(cur.id); toast("복원했습니다. 복원 직전 원고도 이력에 있습니다."); close(); }}>이 원고로 복원</Act></div><div className="sug old" tabIndex={0} role="region" aria-label="차이"><Diff a={docText(cur.doc)} b={docText(now())} /></div></> : <p className="muted">비교할 시점을 고르세요.</p>}</div></div></Dialog>;
}
function Conflict({ mine, theirs, pick }: { mine: Doc; theirs: Theirs; pick: (k: "mine" | "theirs") => Promise<void> }) {
  const a = docText(theirs.doc), b = docText(mine);
  return <Dialog title="같은 회차가 다른 곳에서 고쳐졌습니다" wide close={() => toast("어느 글을 쓸지 골라야 저장이 이어집니다.")}><p>덮어쓰지 않고 멈췄습니다. 계속 쓸 글을 고르세요. 고르지 않은 글은 이력에 남습니다.</p>
    <div className="two"><section><h3>서버에 있는 글, {num(count(a).all)}자</h3><div className="sug old" tabIndex={0} role="region" aria-label="서버에 있는 글"><Diff a={a} b={b} only="a" /></div><Act run={() => pick("theirs")}>서버의 글로 계속</Act></section><section><h3>이 화면의 글, {num(count(b).all)}자</h3><div className="sug old" tabIndex={0} role="region" aria-label="이 화면의 글"><Diff a={a} b={b} only="b" /></div><Act className="btn main" run={() => pick("mine")}>이 화면의 글로 계속</Act></section></div></Dialog>;
}
