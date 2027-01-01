"use client";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { post } from "./api.ts";
import { allEps, epName, Loading, oops, phone, useGet, useStored, type WorkData } from "./parts.tsx";
import { Ctx, useSpace as useSpaceHere, type Ask, type Handle, type SpaceCtx } from "./ctx.ts";
import { Write } from "./write.tsx";
import { Panel } from "./panel.tsx";
import { Finish } from "./finish.tsx";
import { Plot } from "./plot.tsx";
import { Bible, BibleList } from "./bible.tsx";
import { Research, ResearchList } from "./research.tsx";
import { Images, ImageList } from "./image.tsx";
import { Settings } from "./settings.tsx";
import { Search } from "./search.tsx";
import { Structure } from "./structure.tsx";
import { ChevronLeftIcon, CircleCheckIcon, ListOrderedIcon, PanelLeftCloseIcon, PanelLeftOpenIcon, PlusIcon, SparklesIcon, TriangleAlertIcon } from "lucide-react";
import { SecTile } from "./icons.tsx";

const NAV = [["write", "원고"], ["plot", "플롯과 복선"], ["bible", "설정집"], ["research", "자료 조사"], ["image", "이미지"]] as const;
const TITLE: Record<string, string> = { ...Object.fromEntries(NAV), finish: "회차 정리", settings: "작품 설정", search: "검색과 바꾸기" };

export function Space({ workId }: { workId: string }) {
  const [, , , view = "", id] = usePathname().split("/"), w = useGet<WorkData>(`/works/${workId}`), b = useGet<{ entries: (SpaceCtx["names"][number])[] }>(`/works/${workId}/bible`), o = useGet(`/works/${workId}/ai/options`);
  const [ai, setAi] = useStored<{ on: boolean; tab: "talk" | "ref" | "chk" }>("ui:ai", { on: false, tab: "talk" }), [wide, setWide] = useState(false), [fold, setFold] = useStored("ui:fold", false), [small, setSmall] = useState(true), [last, setLast] = useStored<string | null>(`ui:ep:${workId}`, null), [tick, setTick] = useState<Record<string, number>>({}), [ask, setAsk] = useState<Ask | null>(null), [runs, setRuns] = useState<string[]>([]), editor = useRef<Handle | null>(null);
  const eps = useMemo(() => new Map((w.data ? allEps(w.data) : []).map((e) => [e.id, e])), [w.data]), names = useMemo(() => b.data?.entries ?? [], [b.data]);
  // 화면 이동은 서버를 거치지 않는다. 연결이 끊겨도 메뉴와 회차를 오갈 수 있다.
  const go = useCallback((p: string) => { history.pushState(null, "", `/w/${workId}/${p}`); if (phone()) { setSmall(true); setAi({ ...aiNow.current, on: false }); } document.querySelector(".mid>.scroll")?.scrollTo(0, 0); }, [workId]);
  const aiNow = useRef(ai); aiNow.current = ai;
  const panel = useCallback((tab?: "talk" | "ref" | "chk", big = false) => { setAi({ on: true, tab: tab ?? aiNow.current.tab }); setWide(big); }, [setAi]);
  const changed = useCallback((k: string) => { setTick((t) => ({ ...t, [k]: (t[k] ?? 0) + 1 })); if (k === "bible") void b.load(); if (["episode", "summary", "plot", "saved"].includes(k)) void w.load(); if (k === "options") void o.load(); }, [b.load, w.load, o.load]);
  const startRun = useCallback(async (body: object, big = false) => { try { const { runId } = await post(`/works/${workId}/ai`, body); setRuns((r) => [runId, ...r]); panel("talk", big); return runId as string; } catch (e) { oops(e); } }, [workId, panel]);

  const first = useMemo(() => { const l = [...eps.values()]; return (last && eps.has(last) ? last : l.findLast((e) => e.chars)?.id ?? l[0]?.id) ?? null; }, [eps, last]);
  useEffect(() => { if (w.data && !view && first) history.replaceState(null, "", `/w/${workId}/write/${first}${location.search}`); }, [w.data, view, first, workId]);
  const ep = (view === "write" || view === "finish") && id ? id : first;
  useEffect(() => { if ((view === "write" || view === "finish") && id) setLast(id); }, [view, id]);
  useEffect(() => { if (w.data) document.title = `${view === "write" && id && eps.get(id) ? epName(eps.get(id)!) : TITLE[view] ?? ""} - ${w.data.title}`; }, [w.data, view, id, eps]);

  // 원고는 다른 메뉴로 가도 닫지 않고 숨겨 둔다. 되돌리기 기록과 쓰던 자리가 남는다.
  const kept = useRef<string>(undefined); if (view === "write" && id) kept.current = id; const sheet = kept.current && (view === "write" || eps.has(kept.current)) ? kept.current : undefined;
  useEffect(() => { const l = document.getElementById("list"), c = l?.querySelector("[aria-current]"); if (!l || !c?.getClientRects().length) return; const a = l.getBoundingClientRect(), b = c.getBoundingClientRect(); if (b.top < a.top || b.bottom > a.bottom) l.scrollTop += b.top - a.top - a.height / 3; }, [!!w.data, view, id, small, fold]);

  if (!w.data) return <main className="home"><div className="top"><a className="btn" href="/"><ChevronLeftIcon />내 작품으로</a></div><div className="wrap"><Loading error={w.error} retry={w.load} /></div></main>;
  const ctx: SpaceCtx = { workId, work: w.data, eps, names, options: o.data, view, id, ep, go, reload: w.load, changed, tick, editor, panel, startRun, ask, setAsk }, cur = view === "finish" ? "write" : view;
  return <Ctx.Provider value={ctx}><div className={`space${ai.on ? " ai" : ""}${ai.on && wide ? " wide" : ""}${fold ? " fold" : ""}${small ? " small" : ""}`} data-sec={cur || "write"}>
    <aside className="left" aria-label="작품 메뉴와 목록"><a className="back" href="/"><ChevronLeftIcon />내 작품으로</a><p className="wt">{w.data.title}</p>
      <nav className="nav" aria-label="작품 메뉴">{NAV.map(([k, t]) => <a key={k} href={`/w/${workId}/${k === "write" ? `write/${first ?? ""}` : k}`} aria-current={cur === k ? "page" : undefined} onClick={(e) => { if (e.metaKey || e.ctrlKey) return; e.preventDefault(); go(k === "write" ? `write/${first ?? ""}` : k); }}><SecTile k={k} />{t}</a>)}</nav>
      <div className="list" id="list">{view === "bible" ? <BibleList /> : view === "research" ? <ResearchList /> : view === "image" ? <ImageList /> : <EpList />}</div>
      <div className="foot"><button onClick={() => go("search")} aria-current={view === "search" ? "page" : undefined}><SecTile k="search" />검색</button><button onClick={() => go("settings")} aria-current={view === "settings" ? "page" : undefined}><SecTile k="settings" />작품 설정</button></div></aside>
    <main className="mid"><header className="bar"><button className="btn foldbtn" aria-expanded={!fold} aria-controls="list" onClick={() => setFold(!fold)}>{fold ? <PanelLeftOpenIcon /> : <PanelLeftCloseIcon />}{fold ? "목록 열기" : "목록 닫기"}</button><button className="btn smallbtn" aria-expanded={!small} aria-controls="list" onClick={() => setSmall(!small)}>{small ? <PanelLeftOpenIcon /> : <PanelLeftCloseIcon />}{small ? "목록 열기" : "목록 닫기"}</button>
      <SecTile k={cur} />{view === "write" ? <b className="ttl">{ep && eps.get(ep) ? epName(eps.get(ep)!) : ""}</b> : <h1 className="ttl">{view === "finish" && ep && eps.get(ep) ? `${eps.get(ep)!.no}화 정리` : TITLE[view] ?? ""}</h1>}
      {o.data?.fake && <span className="tag" title="실제 AI에 연결되지 않았습니다.">시험용 AI</span>}
      <span className="end"><button className="btn aibtn" aria-expanded={ai.on} onClick={() => { setAi({ ...ai, on: !ai.on }); setWide(false); }}><SparklesIcon />{ai.on ? "AI 닫기" : "AI 열기"}</button></span></header>
      {sheet && <div className="keep" hidden={view !== "write" || !id}><Write key={sheet} id={sheet} /></div>}
      {view === "write" && id ? null : view === "finish" && id ? <Finish key={id} id={id} /> : view === "plot" ? <Plot /> : view === "bible" ? <Bible key={id ?? ""} /> : view === "research" ? <Research key={id ?? ""} /> : view === "image" ? <Images key={id ?? ""} /> : view === "settings" ? <Settings /> : view === "search" ? <Search /> : <div className="scroll"><p className="muted">{first ? "여는 중입니다." : "회차가 없습니다. 왼쪽에서 회차를 추가하세요."}</p></div>}</main>
    {ai.on && <Panel tab={ai.tab} setTab={(tab) => setAi({ on: true, tab })} wide={wide} setWide={setWide} mine={runs} />}
  </div></Ctx.Provider>;
}

function EpList() {
  const { work, workId, id, ep, go, reload, view } = useSpaceHere(), [shut, setShut] = useStored<string[]>(`ui:shut:${workId}`, []), [edit, setEdit] = useState(false);
  const add = async () => { const v = work.volumes.find((x) => x.episodes.some((e) => e.id === ep)) ?? work.volumes.at(-1); try { const vol = v?.id ?? (await post(`/works/${workId}/volumes`, { title: "1권" })).id, r = await post(`/works/${workId}/episodes`, { volumeId: vol, title: `${allEps(work).length + 1}화` }); await reload(); go(`write/${r.id}`); } catch (e) { oops(e); } };
  return <><h2 className="sr">회차</h2>{work.volumes.map((v) => { const open = !shut.includes(v.id); return <div key={v.id}><button className="vol" aria-expanded={open} onClick={() => setShut(open ? [...shut, v.id] : shut.filter((x) => x !== v.id))}>{v.title}<span>{v.episodes.length}화</span></button>
    {open && <ul>{v.episodes.map((e) => <li key={e.id}><button aria-current={(view === "write" || view === "finish") && id === e.id ? "page" : undefined} onClick={() => go(`write/${e.id}`)}><i>{e.no}화</i><span className="grow">{e.title.replace(/^\d+화\s*/, "") || <span className="muted">제목 없음</span>}</span>{e.status === "done" && <small className={e.stale ? "stale" : "done"} title={e.stale ? "정리한 뒤에 원고를 고쳤습니다" : "완료"}>{e.stale ? <TriangleAlertIcon /> : <CircleCheckIcon />}{e.stale ? "정리 낡음" : "완료"}</small>}</button></li>)}{!v.episodes.length && <li className="muted pad">회차 없음</li>}</ul>}</div>; })}
    <div className="row pad"><button className="btn" onClick={add}><PlusIcon />회차 추가</button><button className="btn" onClick={() => setEdit(true)}><ListOrderedIcon />권과 순서</button></div>{edit && <Structure close={() => setEdit(false)} />}</>;
}
