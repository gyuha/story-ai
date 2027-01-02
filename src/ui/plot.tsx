"use client";
import { useState } from "react";
import { del, get, patch, post, put } from "./api.ts";
import { Act, Dialog, epName, EpSelect, Field, Form, Loading, Tabs, toast, useGet, useStored, type Ep } from "./parts.tsx";
import { useSpace } from "./ctx.ts";
import { ArrowUpIcon, ClapperboardIcon, PenLineIcon, PlusIcon, ScrollTextIcon, SproutIcon, Trash2Icon } from "lucide-react";

type Seed = { id: string; title: string; detail: string; status: "planned" | "planted" | "resolved" | "dropped"; planted: string | null; due: string | null; resolved: string | null; late: boolean };
const ST = { planned: "계획", planted: "심음", resolved: "회수함", dropped: "버림" };
const TABS = [["story", "줄거리", ScrollTextIcon], ["seed", "복선", SproutIcon], ["scene", "장면 계획", ClapperboardIcon]] as const;
export function Plot() {
  const [tab, setTab] = useStored<(typeof TABS)[number][0]>("ui:plot", "story");
  const s = useSpace(), seeds = useGet<Seed[]>(`/works/${s.workId}/foreshadows`), [edit, setEdit] = useState<Partial<Seed> | null>(null), vol = s.work.volumes.find((v) => v.episodes.some((e) => e.id === s.ep)) ?? s.work.volumes[0], [vid, setVid] = useState<string>(), v = s.work.volumes.find((x) => x.id === vid) ?? vol, eps = v?.episodes ?? [];
  const no = (id: string | null) => (id ? s.eps.get(id)?.no : undefined), late = seeds.data?.filter((f) => f.late) ?? [];
  /** 칸 하나의 상태. 색만이 아니라 글로도 읽힌다. */
  const cell = (f: Seed, e: Ep) => { const a = no(f.planted), z = no(f.resolved) ?? no(f.due); return e.id === f.planted ? (f.planted === (f.resolved ?? f.due) ? "s e" : "s") : e.id === (f.resolved ?? f.due) ? "e" : a !== undefined && z !== undefined && e.no > a && e.no < z ? "m" : a !== undefined && z === undefined && e.no > a && f.status === "planted" ? "m" : ""; }, say = (f: Seed, c: string) => [c.includes("s") && "심음", c.includes("e") && (f.resolved ? "회수함" : "회수 예정"), c === "m" && "이어짐"].filter(Boolean).join(", ");
  // 저장하지 않은 글이 탭을 옮겨도 남도록 세 칸을 모두 그려 두고 고른 것만 보인다.
  const pane = (k: string) => ({ id: `plot-${k}`, role: "tabpanel", "aria-labelledby": `plottab-${k}`, hidden: tab !== k, className: "scroll" });
  return <><Tabs id="plottab" label="플롯과 복선" cur={tab} pick={setTab} panel={(k) => `plot-${k}`} items={TABS.map(([k, t, I]) => [k, t, <I />, k === "seed" && !!late.length && <span className="secret">늦음 {late.length}</span>] as const)}>
    {s.work.volumes.length > 1 && <select className="end" aria-label="권" value={v?.id} onChange={(e) => setVid(e.target.value)}>{s.work.volumes.map((x) => <option key={x.id} value={x.id}>{x.title}</option>)}</select>}</Tabs>
  <div {...pane("story")}><div className="doc">
    <section className="panelbox"><h2><ScrollTextIcon />작품 줄거리</h2><Form className="stack" key={s.work.synopsis} run={async (d) => { await patch(`/works/${s.workId}`, { synopsis: d.t }); await s.reload(); toast("작품 줄거리를 저장했습니다."); }}><textarea name="t" aria-label="작품 줄거리" rows={4} maxLength={5000} defaultValue={s.work.synopsis} /><div><button className="btn">저장</button></div></Form></section>
    {v && <section className="panelbox"><h2><ScrollTextIcon />{v.title} 줄거리</h2><Form className="stack" key={v.id + v.outline} run={async (d) => { await patch(`/works/${s.workId}/volumes/${v.id}`, { outline: d.t }); await s.reload(); toast("권 줄거리를 저장했습니다."); }}><textarea name="t" aria-label={`${v.title} 줄거리`} rows={3} maxLength={10000} defaultValue={v.outline} /><div><button className="btn">저장</button></div></Form></section>}
  </div></div>
  <div {...pane("seed")}><div className="doc">
    <div className="row between"><p className="muted">{seeds.data && !seeds.data.length ? "아직 복선이 없습니다. 회차를 정리할 때 후보를 뽑아 줍니다." : "이름을 누르면 고칠 수 있습니다."}</p><button className="btn main" onClick={() => setEdit({})}><PlusIcon />복선 추가</button></div>
      {!seeds.data ? <Loading error={seeds.error} retry={seeds.load} /> : !!seeds.data.length && <>
        {late.map((f) => <p className="secret" key={f.id}>‘{f.title}’은 {no(f.due)}화에서 회수할 예정이었지만 아직 남아 있습니다.</p>)}
        <div className="plot" tabIndex={0} role="region" aria-label="회차별 복선"><table className="thread"><thead><tr><th scope="col">복선</th>{eps.map((e) => <th key={e.id} scope="col" className={e.id === s.ep ? "cur" : ""}>{e.no}화</th>)}<th scope="col">상태</th></tr></thead><tbody>{seeds.data.map((f) => <tr key={f.id} className={f.late ? "late" : f.status === "dropped" ? "gone" : ""}><th scope="row"><button className="link" onClick={() => setEdit(f)}>{f.title}</button></th>{eps.map((e) => { const c = cell(f, e); return <td key={e.id} className={c ? `in ${c}${f.resolved ? " ok" : ""}` : ""}><span className="sr">{say(f, c)}</span></td>; })}<td>{ST[f.status]}{f.late && ", 늦음"}</td></tr>)}</tbody></table></div><p className="muted">채운 점은 심은 회차, 빈 점은 회수할 회차입니다. 다른 권에 걸친 복선은 그 권에서 이어서 보입니다.</p></>}
  </div></div>
  <div {...pane("scene")}><div className="doc">{eps.map((e) => <Scenes key={e.id} e={e} open={e.id === s.ep} />)}{!eps.length && <p className="muted">이 권에는 아직 회차가 없습니다.</p>}</div></div>
  {edit && <Dialog title={edit.id ? "복선 고치기" : "복선 추가"} close={() => setEdit(null)}><SeedForm f={edit} done={async () => { setEdit(null); await seeds.load(); }} /></Dialog>}</>;
}
function SeedForm({ f, done }: { f: Partial<Seed>; done: () => Promise<void> }) {
  const s = useSpace(), [v, set] = useState({ planted: f.planted ?? null, due: f.due ?? null, resolved: f.resolved ?? null, status: f.status ?? "planned" as Seed["status"] }), url = `/works/${s.workId}/foreshadows`;
  const when = (k: "planted" | "resolved", x: string | null) => set({ ...v, [k]: x, status: k === "resolved" ? (x ? "resolved" : v.planted ? "planted" : "planned") : x && v.status === "planned" ? "planted" : v.status });
  return <Form className="form" run={async (d) => { const b = { title: d.title, detail: d.detail, ...v }; await (f.id ? put(`${url}/${f.id}`, b) : post(url, b)); await done(); }}><Field label="이름" full><input name="title" defaultValue={f.title} required maxLength={300} autoFocus /></Field><Field label="내용" full><textarea name="detail" rows={3} defaultValue={f.detail} maxLength={5000} /></Field>
    <Field label="심은 회차"><EpSelect work={s.work} value={v.planted} set={(x) => when("planted", x)} none="아직 안 심음" /></Field><Field label="회수할 회차"><EpSelect work={s.work} value={v.due} set={(x) => set({ ...v, due: x })} none="정하지 않음" /></Field><Field label="회수한 회차"><EpSelect work={s.work} value={v.resolved} set={(x) => when("resolved", x)} none="아직 안 함" /></Field>
    <Field label="상태"><select value={v.status} onChange={(e) => set({ ...v, status: e.target.value as Seed["status"] })}>{Object.entries(ST).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></Field><div className="full row"><button className="btn main">저장</button>{f.id && <Act className="btn bad" run={async () => { if (!confirm("이 복선을 지울까요?")) return; await del(`${url}/${f.id}`); await done(); }}><Trash2Icon />지우기</Act>}</div></Form>;
}
function Scenes({ e, open }: { e: Ep; open: boolean }) {
  const s = useSpace(), [on, setOn] = useState(open), d = useGet<{ outline: string[]; summary: string; stale: boolean }>(on ? `/works/${s.workId}/episodes/${e.id}` : null), [edit, setEdit] = useState<string[]>(), list = edit ?? d.data?.outline ?? [], url = `/works/${s.workId}/episodes/${e.id}`;
  const save = async () => { await patch(url, { outline: list.map((x) => x.trim()).filter(Boolean) }); setEdit(undefined); d.set(await get(url)); toast(`${e.no}화 장면 계획을 저장했습니다.`); };
  return <details className="panelbox" open={on} onToggle={(x) => setOn(x.currentTarget.open)}><summary>{epName(e)}</summary>{!d.data ? <Loading error={d.error} /> : <>
    <ol className="scenes">{list.map((x, i) => <li key={i}><textarea aria-label={`${e.no}화 장면 ${i + 1}`} rows={2} value={x} maxLength={4000} onChange={(ev) => setEdit(list.map((y, j) => (j === i ? ev.target.value : y)))} /><span className="row"><button className="btn" aria-label={`장면 ${i + 1} 위로`} disabled={!i} onClick={() => setEdit(list.map((y, j) => (j === i - 1 ? x : j === i ? list[i - 1] : y)))}><ArrowUpIcon /></button><button className="btn" aria-label={`장면 ${i + 1} 지우기`} onClick={() => setEdit(list.filter((_, j) => j !== i))}><Trash2Icon />지우기</button></span></li>)}</ol>
    <div className="row"><button className="btn" onClick={() => setEdit([...list, ""])}><PlusIcon />장면 추가</button>{edit && <Act className="btn main" run={save}>장면 계획 저장</Act>}<button className="btn" onClick={() => s.go(`write/${e.id}`)}><PenLineIcon />원고 열기</button></div>{d.data.summary && <p className="muted pre">정리한 줄거리{d.data.stale && "(원고를 고치기 전)"}: {d.data.summary}</p>}</>}</details>;
}
