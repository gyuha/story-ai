"use client";
import { useEffect, useState } from "react";
import { ApiError, get, num, post } from "./api.ts";
import { Act, epName, Field, Form, toast } from "./parts.tsx";
import { useSpace } from "./ctx.ts";
import { EyeIcon, ReplaceIcon, Undo2Icon } from "lucide-react";

type Hit = { kind: "episode" | "bible" | "note"; id: string; title: string; no?: number; snippet: string };
type Found = { id: string; no: number; title: string; version: number; hits: { at: number; before: string; after: string }[] };
const KIND = { episode: "원고", bible: "설정집", note: "자료" };
const Mark = ({ t, q }: { t: string; q: string }) => { const i = t.indexOf(q); return i < 0 ? <>{t}</> : <>{t.slice(0, i)}<mark>{q}</mark>{t.slice(i + q.length)}</>; };
export function Search() {
  const s = useSpace(), [q, setQ] = useState(() => (typeof location === "undefined" ? "" : new URLSearchParams(location.search).get("q") ?? "")), [r, setR] = useState<Hit[]>(), [err, setErr] = useState(""), t = q.trim().normalize("NFC");
  useEffect(() => { if (!t) { setR(undefined); return; } let on = true; const w = setTimeout(() => get(`/works/${s.workId}/search?q=${encodeURIComponent(t)}`).then((x) => { if (on) { setR(x); setErr(""); } }, (e) => on && setErr(e.message)), 250); return () => { on = false; clearTimeout(w); }; }, [t, s.workId]);
  return <div className="scroll"><div className="doc"><section className="panelbox"><Field label="원고, 설정, 자료에서 찾기"><input type="search" value={q} onChange={(e) => setQ(e.target.value)} autoFocus maxLength={200} /></Field>{err && <p className="err" role="alert">{err}</p>}<p role="status" className="muted">{r && (r.length ? `${r.length}개를 찾았습니다.` : "찾은 것이 없습니다.")}</p>
    {(["episode", "bible", "note"] as const).map((k) => { const l = r?.filter((x) => x.kind === k) ?? []; return l.length ? <div key={k}><h3>{KIND[k]}</h3><ul className="lines">{l.map((x) => <li key={x.id}><button className="link" onClick={() => { s.go(`${k === "episode" ? "write" : k === "bible" ? "bible" : "research"}/${x.id}`); if (k === "episode") jump(s, t); }}>{k === "episode" ? epName({ no: x.no!, title: x.title }) : x.title}</button><span><Mark t={x.snippet} q={t} /></span></li>)}</ul></div> : null; })}</section><Replace /></div></div>;
}
/** 원고가 열리면 찾은 자리로 옮긴다. */
function jump(s: ReturnType<typeof useSpace>, q: string) { let n = 0; const t = setInterval(() => { if (s.editor.current?.find(q) || ++n > 30) clearInterval(t); }, 100); }
function Replace() {
  const s = useSpace(), url = `/works/${s.workId}/replace`, [f, set] = useState<{ q: string; to: string; eps: Found[] }>(), [off, setOff] = useState<Set<string>>(new Set()), [done, setDone] = useState<{ batch: string; count: number }>(), left = f?.eps.reduce((n, e) => n + e.hits.filter((h) => !off.has(`${e.id}:${h.at}`)).length, 0) ?? 0;
  const undo = async (force = false) => { try { const r = await post(`${url}/undo`, { batch: done!.batch, force }); setDone(undefined); s.changed("episode"); toast(`회차 ${r.count}개를 바꾸기 전으로 되돌렸습니다.`); } catch (e) { if (e instanceof ApiError && e.code === "edited_after" && confirm(e.message + " 되돌릴까요?")) return undo(true); throw e; } };
  return <section className="panelbox"><h2><ReplaceIcon />찾아 바꾸기</h2><Form className="form" run={async (d) => { setDone(undefined); setOff(new Set()); set({ q: d.q.normalize("NFC"), to: d.to, eps: await post(`${url}/preview`, { find: d.q, ...(d.ep ? { episodeId: d.ep } : {}) }) }); }}><Field label="찾을 말"><input name="q" required maxLength={500} /></Field><Field label="바꿀 말"><input name="to" maxLength={500} /></Field><Field label="범위"><select name="ep"><option value="">작품 전체</option>{[...s.eps.values()].map((e) => <option key={e.id} value={e.id}>{epName(e)}</option>)}</select></Field><div className="full"><button className="btn"><EyeIcon />미리 보기</button></div></Form>
    {done && <div className="warn ok" role="status"><p>{num(done.count)}곳을 바꿨습니다.</p><Act run={() => undo()}><Undo2Icon />한 번에 되돌리기</Act></div>}
    {f && (!f.eps.length ? <p role="status">‘{f.q}’이 나온 곳이 없습니다.</p> : <><p className="muted">조사는 자동으로 고치지 않습니다. 바꾸지 않을 곳은 표시를 지우세요.</p>{f.eps.map((e) => <fieldset key={e.id}><legend>{epName(e)}</legend>{e.hits.slice(0, 200).map((h) => { const k = `${e.id}:${h.at}`; return <label className="check" key={k}><input type="checkbox" checked={!off.has(k)} onChange={() => setOff((o) => { const n = new Set(o); if (!n.delete(k)) n.add(k); return n; })} /><span>{h.before}<del>{f.q}</del><ins>{f.to}</ins>{h.after}</span></label>; })}{e.hits.length > 200 && <p className="muted">이 회차의 나머지 {e.hits.length - 200}곳도 함께 바꿉니다.</p>}</fieldset>)}
      <Act className="btn main" disabled={!left} run={async () => { const r = await post(`${url}/apply`, { find: f.q, replace: f.to, episodes: f.eps.map((e) => ({ id: e.id, version: e.version, at: e.hits.map((h) => h.at).filter((a) => !off.has(`${e.id}:${a}`)) })).filter((e) => e.at.length) }); setDone(r); set(undefined); s.changed("episode"); }}>{num(left)}곳 바꾸기</Act></>)}</section>;
}
