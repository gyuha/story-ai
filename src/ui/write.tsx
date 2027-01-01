"use client";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { Selection } from "@tiptap/pm/state";
import { EditorContent, useEditor, type Editor } from "@tiptap/react";
import { ApiError, get, num, patch, post, put, when } from "./api.ts";
import { Act, Dialog, Diff, Field, Form, Loading, oops, phone, toast, useGet, useStored, STATUS } from "./parts.tsx";
import { applyDoc, extensions, locate, paraEnd, refreshNames, setFresh, setSlots, setSpots, tail, text, toOff, toPos } from "./editor.ts";
import { Most, pad, useCost } from "./run.tsx";
import { EditMenu, type Menu } from "./menu.tsx";
import type { Seed } from "./panel.tsx";
import { draftStore, holdTab, orphans, Saver, type SaveState, type Theirs } from "./saver.ts";
import { cleanDoc, count, docText, type Doc } from "../shared/doc.ts";
import { useSpace, type Handle } from "./ctx.ts";
import { CircleCheckIcon, ClapperboardIcon, ClipboardListIcon, CloudAlertIcon, CloudCheckIcon, CloudOffIcon, CloudUploadIcon, FoldVerticalIcon, HistoryIcon, LightbulbIcon, MessageCircleIcon, PaletteIcon, PencilIcon, RotateCcwIcon, SaveIcon, ScrollTextIcon, ShieldCheckIcon, SparklesIcon, StickyNoteIcon, UnfoldVerticalIcon, WandSparklesIcon, type LucideIcon } from "lucide-react";

type View = { id: string; title: string; no: number; status: keyof typeof STATUS; version: number; doc: Doc };
const SAY: Record<SaveState, string> = { saved: "저장됨", dirty: "저장 대기", saving: "저장 중", offline: "연결 끊김. 이 브라우저에 보관 중", conflict: "다른 곳에서 고친 글이 있음", signed_out: "로그인이 끊김. 이 브라우저에 보관 중", error: "저장 실패" };

const CLOUD: Record<SaveState, LucideIcon> = { saved: CloudCheckIcon, dirty: CloudUploadIcon, saving: CloudUploadIcon, offline: CloudOffIcon, conflict: CloudAlertIcon, signed_out: CloudOffIcon, error: CloudAlertIcon };

export function Write({ id }: { id: string }) {
  const { data, error, load } = useLoad(id);
  if (!data) return <div className="scroll"><Loading error={error} retry={load} /></div>;
  return <Sheet key={data.key} v={data.v} start={data.start} />;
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

/** 회차마다 커서 자리와 화면 맨 위에 보이던 글자 자리를 이 브라우저에 기억한다. 창 크기가 달라도 맞도록 픽셀이 아니라 글자로 적는다. */
type Spot = { at: number; see: number | null };
const spotKey = (id: string) => `ui:at:${id}`, recall = (id: string): Spot | null => { try { return JSON.parse(localStorage.getItem(spotKey(id)) ?? "null"); } catch { return null; } };

function Sheet({ v, start }: { v: View; start: Start }) {
  const s = useSpace(), change = useRef(s.changed), names = useRef(s.names), live = useRef<{ saver: Saver; editor: Editor }>(null), [state, setState] = useState<{ s: SaveState; m?: string }>({ s: "saved" }), [status, setStatus] = useState(v.status), [clash, setClash] = useState(start.conflict), [open, setOpen] = useState<"" | "history" | "synopsis">(""), [menu, setMenu] = useState<Menu | null>(null);
  const [sel, setSel] = useState<{ from: number; to: number; text: string } | null>(null), [memo, setMemo] = useState<{ id: string; text: string; from: number; to: number; fresh: boolean } | null>(null), [n, setN] = useState(() => count(docText(start.doc))), scroll = useRef<HTMLDivElement>(null), see = useRef<number | null>(undefined), shown = useRef(false), later = useRef<ReturnType<typeof setTimeout>>(undefined), [spot, setSpot] = useState(""), on = s.view === "write" && s.id === v.id, timer = useRef<ReturnType<typeof setTimeout>>(undefined), url = `/works/${s.workId}/episodes/${v.id}`;
  const pickSel = (ed: Editor) => {
    const { from, to, empty } = ed.state.selection, a = toOff(ed.state.doc, from), b = toOff(ed.state.doc, to); moved();
    if (empty) { setSel((o) => (o ? null : o)); return; }
    const t = text(ed.state.doc).slice(a, b); if (!t.trim()) return setSel(null);
    setSel({ from: a, to: b, text: t });
  };
  /** AI 글이 들어갈 자리: 커서가 있는 문단의 끝 */
  const slot = (ed: Editor) => paraEnd(text(ed.state.doc), toOff(ed.state.doc, ed.state.selection.to));
  const keep = (ed: Editor) => { if (see.current !== undefined) try { localStorage.setItem(spotKey(v.id), JSON.stringify({ at: toOff(ed.state.doc, ed.state.selection.to), see: see.current } satisfies Spot)); } catch { /* 기억하지 못해도 쓰는 데는 지장이 없다 */ } };
  /** 커서나 화면이 움직이다 멈추면 자리를 적는다. */
  const moved = () => { clearTimeout(later.current); later.current = setTimeout(() => {
    const ed = live.current?.editor, box = scroll.current; if (!ed || !box?.getClientRects().length) return;
    const top = box.getBoundingClientRect().top, p = ed.view.dom.getBoundingClientRect(), hit = p.top > top ? null : ed.view.posAtCoords({ left: p.left + 4, top: top + 6 });
    see.current = hit && toOff(ed.state.doc, hit.pos); keep(ed); setSpot(tail(text(ed.state.doc).slice(0, slot(ed))));
  }, 300); };
  /** 그 글자가 화면 위에서 gap만큼 아래에 오게 한다. */
  const scrollTo = (ed: Editor, off: number, gap: number) => { const b = scroll.current!; b.scrollTop += ed.view.coordsAtPos(toPos(ed.state.doc, off)).top - b.getBoundingClientRect().top - gap; };
  const reveal = (ed: Editor, off: number) => { const b = scroll.current!.getBoundingClientRect(), y = ed.view.coordsAtPos(toPos(ed.state.doc, off)).top; if (y < b.top + 90 || y > b.bottom - 120) scrollTo(ed, off, b.height / 4); };
  const caret = (ed: Editor, off: number) => ed.view.dispatch(ed.state.tr.setSelection(Selection.near(ed.state.doc.resolve(toPos(ed.state.doc, off)), -1)));
  const editor = useEditor({
    immediatelyRender: false, shouldRerenderOnTransaction: false, extensions: extensions(() => names.current), content: start.doc,
    editorProps: { attributes: { class: "prose", role: "textbox", "aria-multiline": "true", "aria-label": `${v.no}화 본문`, spellcheck: "false" },
      handleClickOn: (view, pos, _n, _p, e) => { const el = (e.target as HTMLElement).closest?.("[data-memo]"); if (!el) return false; const m = view.state.doc.resolve(pos).marks().find((x) => x.type.name === "memo") ?? view.state.doc.nodeAt(pos)?.marks.find((x) => x.type.name === "memo"); if (m) openMemo(m.attrs.id); return false; },
      handleKeyDown: (_v, e) => { if (e.key === "Escape") setSel(null); return false; } },
    onUpdate: ({ editor: e, transaction: t }) => { moved(); if (!t.getMeta("remote")) live.current?.saver.change(); clearTimeout(timer.current); timer.current = setTimeout(() => setN(count(text(e.state.doc))), 60); },
    onSelectionUpdate: ({ editor: e }) => pickSel(e),
  });
  const openMemo = (mid: string) => { const e = live.current?.editor; if (!e) return; let f = -1, t = -1, body = ""; e.state.doc.descendants((x, p) => { const m = x.marks.find((k) => k.type.name === "memo" && k.attrs.id === mid); if (m) { if (f < 0) f = p; t = p + x.nodeSize; body = m.attrs.text; } }); if (f >= 0) setMemo({ id: mid, text: body, from: f, to: t, fresh: false }); };
  useEffect(() => { names.current = s.names; if (editor?.view) refreshNames(editor.view); }, [s.names, editor]);
  useEffect(() => {
    if (!editor) return;
    const saver = new Saver({ version: v.version, doc: v.doc, read: () => editor.getJSON() as Doc, store: draftStore(v.id), put: (version, doc) => put(url, { version, doc }), on: (x, m) => setState({ s: x, m }), saved: (r) => { setStatus(r.status as View["status"]); change.current("saved"); }, conflict: (mine, theirs) => setClash({ mine, theirs }) });
    live.current = { saver, editor }; if (start.from) { saver.change(); saver.now(); toast("저장되지 않았던 글을 되살렸습니다."); }
    const on = () => saver.now(), hide = () => { if (document.visibilityState === "hidden") { saver.stashNow(); saver.now(); } }, bye = () => { saver.stashNow(); keep(editor); };
    addEventListener("online", on); document.addEventListener("visibilitychange", hide); addEventListener("pagehide", bye);
    return () => { removeEventListener("online", on); document.removeEventListener("visibilitychange", hide); removeEventListener("pagehide", bye); clearTimeout(later.current); saver.stop(); live.current = null; };
  }, [editor]);
  // 원고가 보이는 동안에만 다른 칸에 손잡이를 내준다.
  useEffect(() => {
    if (!editor || !on) return;
    const { saver } = live.current!, find = (q: string) => { const t = text(editor.state.doc), i = t.indexOf(q); return i < 0 ? null : { from: i, to: i + q.length }; };
    let glow: ReturnType<typeof setTimeout>; const handle: Handle = s.editor.current = {
      episodeId: v.id, flush: () => saver.flush(),
      change: async (f) => { const version = await saver.flush(); editor.setEditable(false, false); try { const r = await f(version); if (r.doc) { applyDoc(editor.view, r.doc); saver.adopt(r.version!, r.doc); setN(count(docText(r.doc))); } return r; } finally { editor.setEditable(true, false); } },
      range: () => { const a = editor.state.selection, from = toOff(editor.state.doc, a.from), to = toOff(editor.state.doc, a.to); return { from, to, text: text(editor.state.doc).slice(from, to) }; },
      find: (q) => { const r = find(q); if (!r) { toast("원고에서 그 문장을 찾지 못했습니다. 이미 고쳤을 수 있습니다."); return false; } const from = toPos(editor.state.doc, r.from), to = toPos(editor.state.doc, r.to); editor.chain().setTextSelection({ from, to }).focus().run(); editor.view.domAtPos(from).node.parentElement?.scrollIntoView({ block: "center" }); return true; },
      mark: (l) => setSpots(editor.view, l.flatMap((x) => { const r = find(x.quote); return r ? [{ ...r, cls: x.cls }] : []; })),
      slots: (l) => setSlots(editor.view, l.flatMap(({ p, label }) => { const w = locate(text(editor.state.doc), p); return w ? [{ at: w.from, label }] : []; })),
      where: (p) => locate(text(editor.state.doc), p),
      reveal: (at) => reveal(editor, at),
      land: ({ from, to }) => {
        const doc = editor.state.doc, at = from + (text(doc)[from] === "\n" ? 1 : 0); caret(editor, to); setSlots(editor.view, []); setFresh(editor.view, [{ from: at, to, cls: "new" }]); clearTimeout(glow); glow = setTimeout(() => setFresh(editor.view, []), 4000);
        reveal(editor, at); if (!phone()) editor.view.focus();
        return () => { if (live.current?.editor !== editor || !editor.state.doc.eq(doc)) return toast("그 뒤에 고친 글이 있습니다. 이력에서 되돌리세요."); editor.commands.undo(); toast("수락하기 전으로 되돌렸습니다."); };
      },
      memos: () => { const out = new Map<string, { id: string; text: string; quote: string }>(); editor.state.doc.descendants((x) => { for (const m of x.marks) if (m.type.name === "memo") { const o = out.get(m.attrs.id); out.set(m.attrs.id, { id: m.attrs.id, text: m.attrs.text, quote: (o?.quote ?? "") + (x.text ?? "") }); } }); return [...out.values()]; },
    };
    const again = shown.current, q = new URLSearchParams(location.search).get("find"); shown.current = true; if (q) history.replaceState(history.state, "", location.pathname);
    // 숨어 있는 동안 바꾸기나 복원으로 서버 원고가 달라졌으면 맞춘다. 여기에 저장 안 된 글이 있으면 평소의 충돌 처리에 맡긴다.
    const sync = async () => { const r = await get<View>(url); if (live.current?.saver !== saver) return; setStatus(r.status); if (saver.state === "saved" && r.version > saver.version) { applyDoc(editor.view, r.doc); saver.adopt(r.version, r.doc); setN(count(docText(r.doc))); } };
    if (again) void sync().catch(() => {}).then(() => { if (q && s.editor.current === handle) handle.find(q); }); else if (q) handle.find(q);
    if (!q) {
      const mem = recall(v.id); if (mem) see.current = mem.see; const box = scroll.current!, end = text(editor.state.doc).length; if (!again) caret(editor, mem ? Math.min(mem.at, end) : end);
      // 기억한 자리가 없으면 글 끝에서, 완료한 회차는 처음부터 연다.
      const back = () => { if (mem ? mem.see === null : v.status === "done") box.scrollTop = 0; else if (mem) scrollTo(editor, Math.min(mem.see!, end), 0); else scrollTo(editor, end, box.clientHeight * 0.6); };
      back(); const top = box.scrollTop; void document.fonts.ready.then(() => { if (live.current?.editor === editor && box.scrollTop === top && box.getClientRects().length) back(); });
      const f = document.activeElement; if (!phone() && (!f || f === document.body || f.closest(".left"))) editor.view.focus();
    }
    moved(); s.changed("open");
    return () => { clearTimeout(later.current); clearTimeout(glow); setFresh(editor.view, []); keep(editor); saver.now(); s.editor.current = null; };
  }, [editor, on]);

  const target = async (f: (version: number) => object, wide?: boolean) => { try { const version = await live.current!.saver.flush(); await s.startRun(f(version), wide); } catch (e) { oops(e); } };
  const revise = (mode: string, instruction = "") => { if (!sel) return; setSel(null); void target((version) => ({ task: "revise", episodeId: v.id, version, from: sel.from, to: sel.to, mode, instruction })); };
  const newMemo = () => { const e = live.current!.editor, { from, to } = e.state.selection; setMemo({ id: crypto.randomUUID(), text: "", from, to, fresh: true }); setSel(null); };
  /** 마우스 오른쪽 버튼이나 메뉴 키. 고른 글 밖을 누르면 그 자리로 커서를 옮긴다. 손가락으로 길게 누르면 기기의 글 선택 메뉴를 그대로 쓴다. */
  const onMenu = (ev: React.MouseEvent) => {
    if (!editor || (ev.target as HTMLElement).closest("input,.tool") || (ev.nativeEvent as PointerEvent).pointerType === "touch") return; ev.preventDefault();
    const r = editor.view.dom.getBoundingClientRect(), hit = editor.view.posAtCoords({ left: Math.min(Math.max(ev.clientX, r.left + 1), r.right - 1), top: Math.min(Math.max(ev.clientY, r.top + 1), r.bottom - 1) }), { from, to, empty } = editor.state.selection;
    if (hit && (empty || hit.pos < from || hit.pos > to)) editor.commands.setTextSelection(hit.pos); setMenu({ x: ev.clientX, y: ev.clientY });
  };
  const seeds = useGet<Seed[]>(`/works/${s.workId}/foreshadows`), late = seeds.data?.filter((f) => f.late).length; useEffect(() => { if (on) void seeds.load(); }, [on, s.tick.foreshadow, s.tick.plot]);
  const goal = s.work.profile.goal, bad = !["saved", "dirty", "saving"].includes(state.s), Cloud = CLOUD[state.s];
  return <>
    <header className="sub"><span role="status" className={bad ? "secret" : "muted"} data-state={state.s}><Cloud />{SAY[state.s]}{state.s === "error" && state.m ? `: ${state.m}` : ""}</span>{state.s === "signed_out" && <a className="link" href="/login" target="_blank" rel="noreferrer">새 탭에서 로그인</a>}
      <span className="muted" data-count={n.all}>{num(n.all)}{goal ? ` / ${num(goal)}` : ""}자{!!goal && <span className="pct"> ({Math.floor((n.all / goal) * 100)}%)</span>}<span className="opt">, 공백 제외 {num(n.noSpace)}자</span></span><span className="opt chip" data-status={status}>{STATUS[status]}</span>
      <span className="end row"><button className="btn" onClick={() => setOpen("history")}><HistoryIcon />이력</button><button className="btn" onClick={() => setOpen("synopsis")}><ScrollTextIcon />줄거리</button><button className="btn" onClick={() => s.panel("ref")}><ClipboardListIcon />이번 회차{!!late && <span className="secret"> 늦은 복선 {late}</span>}</button><button className="btn opt" onClick={() => s.panel("chk")}><ShieldCheckIcon />일관성 점검</button><button className="btn" onClick={async () => { try { await live.current?.saver.flush(); s.go(`finish/${v.id}`); } catch (e) { oops(e); } }}><CircleCheckIcon />회차 완료</button></span></header>
    <div className="scroll" ref={scroll} onScroll={moved} onContextMenu={onMenu}><article className="sheet">
      <Title v={v} />
      <EditorContent editor={editor} />
      {sel && !menu && on && editor && <Tool key={`${sel.from}:${sel.to}`} editor={editor} box={scroll} sel={sel} close={() => { setSel(null); editor.view.focus(); }}><Tools cost={{ task: "revise", episodeId: v.id, from: sel.from, to: sel.to, mode: "expand" }} hold={state.s !== "saved"} version={() => ({ version: live.current!.saver.version })} revise={revise} memo={newMemo} ask={() => { s.setAsk({ selection: sel.text }); s.panel("talk"); setSel(null); }} /></Tool>}
    </article></div>
    <More on={on} id={v.id} hold={state.s !== "saved"} size={Math.ceil(n.all / 1000)} spot={spot} see={() => { const e = live.current!.editor; reveal(e, slot(e)); }} now={() => ({ version: live.current!.saver.version, at: text(live.current!.editor.state.doc).length })} run={(b, wide) => target((version) => ({ episodeId: v.id, version, at: slot(live.current!.editor), ...b }), wide)} />
    {on && menu && editor && <EditMenu key={`${menu.x}:${menu.y}`} at={menu} editor={editor} memo={newMemo} close={() => setMenu(null)} />}
    {on && open === "synopsis" && <Synopsis id={v.id} url={url} hold={state.s !== "saved"} close={() => setOpen("")} run={() => { setOpen(""); void target(() => ({ task: "synopsis", episodeId: v.id })); }} />}
    {on && open === "history" && <History url={url} now={() => live.current!.editor.getJSON() as Doc} close={() => setOpen("")} restore={(rev) => s.editor.current!.change((version) => post(`${url}/revisions/${rev}/restore`, { version }))} keep={async () => { await live.current!.saver.flush(); await post(`${url}/revisions`); }} />}
    {on && clash && <Conflict {...clash} pick={async (keep) => { const mine = live.current!.editor.getJSON() as Doc; const r = await post(`${url}/conflict`, { keep, version: clash.theirs.version, doc: mine }).catch((e: ApiError) => { if (e.code === "conflict") { setClash({ mine, theirs: { version: e.data.version, doc: e.data.doc } }); } throw e; }); applyDoc(live.current!.editor.view, r.doc); live.current!.saver.adopt(r.version, r.doc); setClash(undefined); toast("고르지 않은 글은 이력에 남겼습니다."); }} />}
    {on && memo && <Dialog title={memo.fresh ? "메모 달기" : "메모"} close={() => setMemo(null)}><Form className="stack" run={(d) => { const e = live.current!.editor, t = e.schema.marks.memo; e.view.dispatch(e.state.tr.addMark(memo.from, memo.to, t.create({ id: memo.id, text: d.text.normalize("NFC") }))); setMemo(null); s.changed("memo"); }}><Field label="내용" hint="원고에만 붙고 내보낸 파일에는 들어가지 않습니다."><textarea name="text" rows={4} defaultValue={memo.text} maxLength={5000} required autoFocus /></Field>
      <div className="row"><button className="btn main">저장</button>{!memo.fresh && <button type="button" className="btn" onClick={() => { const e = live.current!.editor; e.view.dispatch(e.state.tr.removeMark(memo.from, memo.to, e.schema.marks.memo)); setMemo(null); s.changed("memo"); }}>메모 지우기</button>}</div></Form></Dialog>}
  </>;
}
function Title({ v }: { v: View }) {
  const s = useSpace(), e = s.eps.get(v.id) ?? v, [t, set] = useState(e.title); useEffect(() => set(e.title), [e.title]);
  return <h1><span className="no">{e.no}화</span><input aria-label="회차 제목" value={t} maxLength={200} onChange={(x) => set(x.target.value)} onKeyDown={(x) => { if (x.key === "Enter" && !x.nativeEvent.isComposing) x.currentTarget.blur(); }} onBlur={async () => { const n = t.trim(); if (!n) return set(e.title); if (n !== e.title) try { await patch(`/works/${s.workId}/episodes/${v.id}`, { title: n }); await s.reload(); } catch (x) { oops(x); } }} /></h1>;
}
/** 고른 문장 위에 뜨는 도구. 위가 좁으면 아래로, 고른 글이 화면보다 길면 화면 위쪽에 붙는다. */
function Tool({ editor, box, sel, close, children }: { editor: Editor; box: RefObject<HTMLDivElement | null>; sel: { from: number; to: number }; close: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const b = box.current!, t = ref.current!, put = () => {
      if (!b.getClientRects().length) return; const d = editor.state.doc, r = b.getBoundingClientRect(), a = editor.view.coordsAtPos(toPos(d, sel.from)), z = editor.view.coordsAtPos(toPos(d, sel.to)), w = t.offsetWidth, h = t.offsetHeight;
      let y = a.top - h - 6; if (y < r.top + 4) y = z.bottom + 6; if (y + h > r.bottom - 4) y = r.top + 8;
      t.style.visibility = z.bottom < r.top || a.top > r.bottom ? "hidden" : ""; t.style.top = `${y - r.top + b.scrollTop}px`; t.style.left = `${Math.max(8, Math.min(a.left - r.left, b.clientWidth - w - 8))}px`;
    }, ro = new ResizeObserver(put); put(); ro.observe(b); ro.observe(t); b.addEventListener("scroll", put, { passive: true });
    return () => { ro.disconnect(); b.removeEventListener("scroll", put); };
  }, [editor, box, sel.from, sel.to]);
  return <div className="tool" ref={ref} role="toolbar" aria-label="고른 문장" onKeyDown={(e) => { if (e.key === "Escape") close(); }}>{children}</div>;
}
function Tools({ cost, hold, version, revise, memo, ask }: { cost: object; hold: boolean; version: () => object; revise: (mode: string, instruction?: string) => void; memo: () => void; ask: () => void }) {
  const s = useSpace(), [want, set] = useState<"" | "tone" | "fix">(""), c = useCost(s.workId, cost, version, hold);
  if (want) return <form className="row" onSubmit={(e) => { e.preventDefault(); const t = new FormData(e.currentTarget).get("t") as string; if (t.trim()) { revise(want, t); set(""); } }}><input name="t" autoFocus aria-label={want === "tone" ? "바꿀 어조" : "요청할 내용"} placeholder={want === "tone" ? "예: 더 차갑고 짧게" : "예: 시선을 황제 쪽으로"} maxLength={4000} /><button>요청</button><button type="button" onClick={() => set("")}>취소</button></form>;
  return <><button onClick={() => revise("fix")}><WandSparklesIcon />다듬기</button><button onClick={() => revise("expand")}><UnfoldVerticalIcon />늘리기</button><button onClick={() => revise("shrink")}><FoldVerticalIcon />줄이기</button><button onClick={() => set("tone")}><PaletteIcon />어조 바꾸기</button><button onClick={() => set("fix")}><PencilIcon />직접 요청</button><span className="muted" title={c?.error}>{c?.error ? "요청할 수 없음" : <Most c={c} />}</span><i aria-hidden /><button onClick={ask}><MessageCircleIcon />대화에 붙이기</button><button onClick={memo}><StickyNoteIcon />메모</button></>;
}
/** 원고 아래에 늘 같은 자리에 있는 AI 요청. 글이 길어도 커서 곁을 떠나지 않는다. */
function More({ on, id, hold, size, spot, see, now, run }: { on: boolean; id: string; hold: boolean; size: number; spot: string; see: () => void; now: () => object; run: (b: object, wide: boolean) => void }) {
  const s = useSpace(), [chars, setChars] = useState(1000), [t, setT] = useState(""), [want, setWant] = useStored<boolean | null>("ui:more", null), show = want ?? !phone();
  // size는 원고가 1,000자 늘 때마다 다시 묻게 하는 값이다. 글 끝을 기준으로 물어 어느 자리에서 시작해도 이보다 많지 않다.
  const ask = (b: object) => (on && show ? { episodeId: id, instruction: pad(t), size, ...b } : null), a = useCost(s.workId, ask({ task: "continue", chars }), now, hold), d = useCost(s.workId, ask({ task: "draft", chars }), now, hold), i = useCost(s.workId, ask({ task: "ideas", kind: "전개" }), now, hold);
  const flip = <button className={show ? "link" : "btn"} aria-expanded={show} onClick={() => setWant(!show)}>{!show && <SparklesIcon />}{show ? "이어쓰기 닫기" : "이어쓰기 열기"}</button>;
  return <section className="cont" aria-label="이어서 쓰기">{!show ? flip : <><div className="row"><button className="btn" onClick={() => run({ task: "continue", chars, instruction: t }, false)}><SparklesIcon />커서 뒤로 이어쓰기 <Most c={a} /></button><button className="btn" onClick={() => run({ task: "draft", chars, instruction: t }, true)}><ClapperboardIcon />장면 초안 <Most c={d} /></button>
    <select aria-label="분량" value={chars} onChange={(e) => setChars(Number(e.target.value))}>{[300, 1000, 2000, 5000].map((c) => <option key={c} value={c}>{num(c)}자쯤</option>)}</select>
    <input aria-label="요청 사항" placeholder="요청 사항(선택). 예: 린이 거짓말을 들키게" value={t} maxLength={4000} onChange={(e) => setT(e.target.value)} /></div>
    <div className="row"><p className="muted">{spot ? <><button className="link" onClick={see}>‘{spot}’ 뒤</button>에 들어갑니다.</> : "원고 맨 앞에 들어갑니다."} {d && d.error === undefined && `${d.modelName}로 보냅니다.`}</p>
      <div className="row end"><span className="muted withicon"><LightbulbIcon />아이디어 <Most c={i} /></span>{["전개", "대사", "이름", "제목"].map((k) => <button key={k} className="btn" onClick={() => run({ task: "ideas", kind: k, instruction: t }, false)}>{k}</button>)}{flip}</div></div>{d?.error && <p className="secret">{d.error}</p>}</>}</section>;
}
/** 이 회차의 저장한 줄거리와, AI로 새로 만드는 버튼. 만든 글은 AI 창에서 수락해야 저장된다. */
function Synopsis({ id, url, hold, close, run }: { id: string; url: string; hold: boolean; close: () => void; run: () => void }) {
  const s = useSpace(), d = useGet<{ summary: string; stale: boolean }>(url), c = useCost(s.workId, { task: "synopsis", episodeId: id }, undefined, hold);
  return <Dialog title="이 회차 줄거리" close={close}>{!d.data ? <Loading error={d.error} retry={d.load} /> : <div className="stack">
    {d.data.summary ? <><p className="pre">{d.data.summary}</p>{d.data.stale && <p className="secret">이 줄거리를 저장한 뒤에 원고를 고쳤습니다.</p>}</> : <p className="muted">아직 저장한 줄거리가 없습니다.</p>}
    <p className="muted">AI가 이 회차의 원고만 읽고 요약합니다. 수락한 줄거리는 다음 회차를 쓸 때 AI가 참고합니다.</p>
    <button className="btn main" disabled={!c || c.error !== undefined} onClick={run}><SparklesIcon />{d.data.summary ? "AI로 다시 요약하기" : "AI로 요약하기"} <Most c={c} /></button>{c?.error && <p className="secret" role="alert">{c.error}</p>}</div>}</Dialog>;
}
const WHY: Record<string, string> = { interval: "자동 저장", manual: "직접 남김", before_ai: "AI 제안 수락 전", before_restore: "복원 전", before_replace: "바꾸기 전", conflict: "충돌 때 고르지 않은 글" };
function History({ url, now, close, restore, keep }: { url: string; now: () => Doc; close: () => void; restore: (rev: string) => Promise<unknown>; keep: () => Promise<void> }) {
  const [list, set] = useState<{ id: string; reason: string; at: number; chars: number }[]>(), [cur, setCur] = useState<{ id: string; at: number; doc: Doc }>(), load = useCallback(() => get(`${url}/revisions`).then(set, oops), [url]);
  useEffect(() => { void load(); }, [load]);
  return <Dialog title="수정 이력" wide close={close}><div className="hist"><div><Act run={async () => { await keep(); await load(); toast("지금 원고를 이력에 남겼습니다."); }}><SaveIcon />지금 원고 남기기</Act>
    {!list ? <Loading /> : !list.length ? <p className="muted">아직 이력이 없습니다. 10분마다, 그리고 AI 제안을 수락하거나 복원하기 직전에 남습니다.</p> : <ul className="pick">{list.map((r) => <li key={r.id}><button aria-current={cur?.id === r.id || undefined} onClick={() => get(`${url}/revisions/${r.id}`).then(setCur, oops)}>{when(r.at)}<br /><span className="muted">{WHY[r.reason]}, {num(r.chars)}자</span></button></li>)}</ul>}</div>
    <div>{cur ? <><div className="row between"><p>{when(cur.at)}의 원고와 지금 원고의 차이입니다. <del>지금은 없는 글</del>, <ins>그 뒤에 쓴 글</ins></p><Act className="btn main" run={async () => { await restore(cur.id); toast("복원했습니다. 복원 직전 원고도 이력에 있습니다."); close(); }}><RotateCcwIcon />이 원고로 복원</Act></div><div className="sug old" tabIndex={0} role="region" aria-label="차이"><Diff a={docText(cur.doc)} b={docText(now())} /></div></> : <p className="muted">비교할 시점을 고르세요.</p>}</div></div></Dialog>;
}
function Conflict({ mine, theirs, pick }: { mine: Doc; theirs: Theirs; pick: (k: "mine" | "theirs") => Promise<void> }) {
  const a = docText(theirs.doc), b = docText(mine);
  return <Dialog title="같은 회차가 다른 곳에서 고쳐졌습니다" wide close={() => toast("어느 글을 쓸지 골라야 저장이 이어집니다.")}><p>덮어쓰지 않고 멈췄습니다. 계속 쓸 글을 고르세요. 고르지 않은 글은 이력에 남습니다.</p>
    <div className="two"><section><h3>서버에 있는 글, {num(count(a).all)}자</h3><div className="sug old" tabIndex={0} role="region" aria-label="서버에 있는 글"><Diff a={a} b={b} only="a" /></div><Act run={() => pick("theirs")}>서버의 글로 계속</Act></section><section><h3>이 화면의 글, {num(count(b).all)}자</h3><div className="sug old" tabIndex={0} role="region" aria-label="이 화면의 글"><Diff a={a} b={b} only="b" /></div><Act className="btn main" run={() => pick("mine")}>이 화면의 글로 계속</Act></section></div></Dialog>;
}
