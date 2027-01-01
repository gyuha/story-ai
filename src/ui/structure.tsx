"use client";
import { useState } from "react";
import { del, patch, post, put } from "./api.ts";
import { Act, Dialog, Form, toast } from "./parts.tsx";
import { useSpace } from "./ctx.ts";
import { ArrowDownIcon, ArrowUpIcon, PlusIcon, Trash2Icon } from "lucide-react";

/** 권과 회차의 순서. 끌어 놓기 대신 버튼으로 옮겨 키보드로도 할 수 있다. */
export function Structure({ close }: { close: () => void }) {
  const s = useSpace(), [vols, set] = useState(() => s.work.volumes.map((v) => ({ id: v.id, title: v.title, episodes: v.episodes.map((e) => ({ id: e.id, title: e.title })) }))), [dirty, setDirty] = useState(false);
  const sync = async () => { await s.reload(); };
  const change = (f: (d: typeof vols) => void) => { const d = structuredClone(vols); f(d); set(d); setDirty(true); };
  const swap = <T,>(a: T[], i: number, j: number) => { [a[i], a[j]] = [a[j], a[i]]; };
  const up = (v: number, i: number) => change((d) => { if (i > 0) swap(d[v].episodes, i, i - 1); else d[v - 1].episodes.push(d[v].episodes.shift()!); }), down = (v: number, i: number) => change((d) => { if (i < d[v].episodes.length - 1) swap(d[v].episodes, i, i + 1); else d[v + 1].episodes.unshift(d[v].episodes.pop()!); });
  const save = async () => { await put(`/works/${s.workId}/structure`, { volumes: vols.map((v) => ({ id: v.id, episodes: v.episodes.map((e) => e.id) })) }); await sync(); setDirty(false); };
  let no = 0;
  return <Dialog title="권과 순서" wide close={() => { if (!dirty || confirm("바꾼 순서를 저장하지 않고 닫을까요?")) close(); }}>
    <p className="muted">순서를 바꿔도 본문, 설정, 복선, 이미지의 연결은 그대로입니다. 첫 회차를 위로 옮기면 앞 권으로 갑니다.</p>
    {vols.map((v, vi) => <section key={v.id} className="panelbox"><div className="row between"><Form className="row" run={async (d) => { await patch(`/works/${s.workId}/volumes/${v.id}`, { title: d.title }); set(vols.map((x) => (x.id === v.id ? { ...x, title: d.title } : x))); await sync(); toast("권 이름을 바꿨습니다."); }}><input name="title" aria-label={`${vi + 1}번째 권 이름`} defaultValue={v.title} required maxLength={200} /><button className="btn">이름 저장</button></Form>
      <span className="row"><button className="btn" aria-label={`${v.title} 위로`} disabled={!vi} onClick={() => change((d) => swap(d, vi, vi - 1))}><ArrowUpIcon /></button><button className="btn" aria-label={`${v.title} 아래로`} disabled={vi === vols.length - 1} onClick={() => change((d) => swap(d, vi, vi + 1))}><ArrowDownIcon /></button>{!v.episodes.length && <Act run={async () => { await del(`/works/${s.workId}/volumes/${v.id}`); set(vols.filter((x) => x.id !== v.id)); await sync(); }}>권 지우기</Act>}</span></div>
      <ol className="order">{v.episodes.map((e, i) => { no++; const n = no; return <li key={e.id}><span><i>{n}화</i> {e.title}</span><span className="row"><button className="btn" aria-label={`${e.title} 위로`} disabled={!i && !vi} onClick={() => up(vi, i)}><ArrowUpIcon /></button><button className="btn" aria-label={`${e.title} 아래로`} disabled={i === v.episodes.length - 1 && vi === vols.length - 1} onClick={() => down(vi, i)}><ArrowDownIcon /></button>
        <Act aria-label={`${e.title} 휴지통으로`} disabled={dirty} run={async () => { if (!confirm(`‘${e.title}’을 휴지통으로 옮길까요? 30일 안에 되돌릴 수 있습니다.`)) return; await del(`/works/${s.workId}/episodes/${e.id}`); set(vols.map((x) => ({ ...x, episodes: x.episodes.filter((y) => y.id !== e.id) }))); await sync(); if (s.id === e.id) s.go(""); }}><Trash2Icon />휴지통으로</Act></span></li>; })}</ol></section>)}
    <div className="row"><Act className="btn main" disabled={!dirty} run={async () => { await save(); toast("순서를 저장했습니다."); }}>순서 저장</Act><Act disabled={dirty} run={async () => { const r = await post(`/works/${s.workId}/volumes`, { title: `${vols.length + 1}권` }); set([...vols, { id: r.id, title: `${vols.length + 1}권`, episodes: [] }]); await sync(); }}><PlusIcon />권 추가</Act></div>
  </Dialog>;
}
