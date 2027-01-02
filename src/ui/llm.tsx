"use client";
import { useEffect, useRef, useState } from "react";
import { del, josa, post, put, when } from "./api.ts";
import { Act, Dialog, Field, Form, Loading, oops, toast, useGet } from "./parts.tsx";
import { Top } from "./home.tsx";
import { ChevronLeftIcon, CpuIcon, CreditCardIcon, ExternalLinkIcon, KeyRoundIcon, ListChecksIcon, LogInIcon, PlugIcon, PlusIcon, RefreshCwIcon, ServerIcon, TerminalIcon, UnplugIcon } from "lucide-react";

type Listed = { id: string; name: string; kind: "text" | "image"; on: boolean; manual?: boolean; in?: number; out?: number };
type Conn = { id: string; provider: string; vendor: string; name: string; url: string | null; hasKey: boolean; hint: string; email: string | null; plan: string | null; status: "checking" | "ok" | "failed"; message: string | null; checkedAt: number | null; models: Listed[] };
type Group = { id: string; name: string; kind: string; own: string; fallback: string; fallbackReady: boolean };
type Data = { chatgpt: boolean; sealed: boolean; owner: boolean; vendors: { id: string; name: string; keys: string | null }[]; connections: Conn[]; server: Listed[]; models: { id: string; name: string; kind: string; groups: string[] }[]; groups: Group[] };

const USAGE = "https://chatgpt.com/settings/usage";
const login = async (id?: string) => { location.href = (await post("/ai/chatgpt", id ? { id } : {})).url; };
/** ChatGPT 로그인을 마치고 돌아온 화면. 한 번만 쓸 수 있는 코드라 두 번 보내지 않는다. */
export function Connected(q: { state: string; code?: string; clientId?: string; error?: string }) {
  const sent = useRef(false), [bad, setBad] = useState("");
  useEffect(() => { if (sent.current) return; sent.current = true; post("/ai/chatgpt/finish", q).then((r) => location.replace(r.first ? "/ai?plan=1" : "/ai"), (e: Error) => setBad(e.message)); }, []);
  return <main className="home"><Top title="ChatGPT 연결"><a className="btn" href="/ai"><ChevronLeftIcon />내 AI로</a></Top><div className="wrap">{bad ? <div className="warn" role="alert"><p>{bad}</p></div> : <p role="status">ChatGPT 로그인을 마무리하는 중입니다.</p>}</div></main>;
}
/** 사용자가 자기 키로 제공사를 연결하고, 쓸 모델과 작업별 기본 모델을 정한다. */
export function MyAi() {
  const l = useGet<Data>("/ai"), d = l.data, [add, setAdd] = useState<string>(), [hello, setHello] = useState(false), [swap, setSwap] = useState<Conn>(), busy = !!d?.connections.some((c) => c.status === "checking");
  useEffect(() => { if (!busy) return; const t = setInterval(() => void l.load(), 1000); return () => clearInterval(t); }, [busy, l.load]);
  useEffect(() => { if (new URLSearchParams(location.search).has("plan")) { setHello(true); history.replaceState(null, "", "/ai"); } }, []);
  const back = <a className="btn" href="/"><ChevronLeftIcon />내 작품으로</a>;
  if (!d) return <main className="home"><Top title="내 AI">{back}</Top><div className="wrap"><Loading error={l.error} retry={l.load} /></div></main>;
  // 누르자마자 바뀌어 보이게 하고, 저장하지 못하면 서버의 값으로 되돌린다.
  const flip = (next: Data, save: () => Promise<unknown>) => { l.set(next); save().catch(oops).finally(() => void l.load()); }, turn = (list: Listed[], id: string, on: boolean) => list.map((m) => (m.id === id ? { ...m, on } : m));
  return <main className="home"><Top title="내 AI">{back}</Top><div className="wrap stack">
    <section className="panelbox"><div className="row between"><h2><KeyRoundIcon />내 API 키</h2><button className="btn main" disabled={!d.sealed} onClick={() => setAdd(d.vendors[0].id)}><PlusIcon />API 키 입력</button></div>
      <p className="muted">내 키로 쓴 비용은 내 제공사 계정에 바로 청구되고, 이 작업실의 월 한도에는 들어가지 않습니다.</p>
      {!d.sealed && <div className="warn" role="alert"><p>서버가 아직 개인 키를 받을 준비가 되지 않았습니다. {d.owner ? <>서버에서 <code>node scripts/setup.ts</code>를 실행하고 작업자를 다시 시작하세요.</> : "소유자에게 알려 주세요."}</p></div>}
      {!d.connections.length && <p>연결한 제공사가 없습니다.{d.server.length > 0 && " 지금은 서버가 제공하는 모델을 씁니다."}</p>}</section>
    <section className="panelbox stack"><h2><CreditCardIcon />내 구독</h2>
      <div className="row between"><div><h3>ChatGPT</h3><p className="muted">{d.chatgpt ? "API 요금 대신 ChatGPT 요금제에 든 사용량으로 이 앱의 글 작업을 합니다." : "이 앱을 본인 컴퓨터에서 localhost로 열었을 때만 연결할 수 있습니다. OpenAI가 공개 주소로 올린 앱에는 따로 승인을 받게 합니다. 여기서는 API 키를 쓰세요."}</p></div>{d.chatgpt && <Act className="btn main" disabled={!d.sealed} run={() => login()}><LogInIcon />ChatGPT로 계속하기</Act>}</div>
      <div className="row between"><div><h3>Claude Max, Ultra, Team</h3><p className="muted">Anthropic은 다른 앱에서 Claude 구독으로 로그인하는 것을 허용하지 않습니다. 대신 이 요금제에는 매달 API 크레딧이 들어 있습니다. <a className="link" href="https://claude.ai/settings/billing" rel="noreferrer" target="_blank">Claude 결제 설정</a>에서 Console 조직을 연결하고, 그 조직의 API 키를 넣으세요. Pro에는 크레딧이 없습니다.</p></div><button className="btn" disabled={!d.sealed} onClick={() => setAdd("anthropic")}><KeyRoundIcon />Claude 키 입력</button></div>
      {d.owner && <div className="row between"><div><h3>이 서버의 Claude Code</h3><p className="muted">서버에 설치해 로그인해 둔 Claude Code로 내 글 작업을 합니다. Claude 구독의 사용량을 씁니다. 소유자에게만 보이고, 초대한 사람은 쓸 수 없습니다. 대화, 자료 조사, 이미지 만들기는 하지 못합니다.</p></div>{!d.connections.some((c) => c.provider === "claude-code") && <Act className="btn" run={async () => { await post("/ai/claude-code", {}); await l.load(); }}><TerminalIcon />Claude Code 연결</Act>}</div>}
      <p className="muted">Gemini와 Grok 구독은 다른 앱에서 쓸 수 없어 API 키로만 연결합니다.</p></section>
    {d.connections.map((c) => <section className="panelbox" key={c.id} aria-label={c.name}><div className="row between"><h2><PlugIcon />{c.name}</h2><div className="row"><Act disabled={c.status === "checking"} run={async () => { await post(`/ai/connections/${c.id}/check`); await l.load(); }}><RefreshCwIcon />다시 확인</Act>{c.provider === "chatgpt" ? <Act disabled={!d.chatgpt} run={() => login(c.id)}><LogInIcon />다시 로그인</Act> : c.provider !== "claude-code" && <button className="btn" onClick={() => setSwap(c)}><KeyRoundIcon />키 바꾸기</button>}
        <Act className="btn bad" run={async () => { if (!confirm(`${josa(c.name, "을", "를")} 끊을까요? 저장한 ${c.provider === "chatgpt" ? "로그인 정보를 지우고" : c.provider === "claude-code" ? "모델 선택을 지우고" : "키를 지우고"}, 이 연결의 모델을 고른 작업은 기본 모델로 돌아갑니다.`)) return; await del(`/ai/connections/${c.id}`); await l.load(); toast("연결을 끊었습니다."); }}><UnplugIcon />연결 끊기</Act></div></div>
      {c.provider === "chatgpt" ? <p className="muted">{c.email && `${c.email}, `}ChatGPT 요금제 사용 중. <a className="link" href={USAGE} rel="noreferrer" target="_blank">사용량 관리</a></p> : c.provider === "claude-code" ? <p className="muted">{c.email ? `${c.email}${c.plan ? ` (${c.plan})` : ""} 계정의 구독 사용량을 씁니다.` : "서버에 로그인된 계정을 씁니다."} 회사 계정이면 관리자가 정한 지침과 계정 이메일이 요청에 함께 들어갑니다.</p> : <p className="muted">{[c.vendor, c.url, c.hasKey ? `키 ${c.hint ? `…${c.hint}` : "저장됨"}` : "키 없음"].filter(Boolean).join(", ")}</p>}
      {c.status === "failed" ? <div className="warn" role="alert"><p>{c.message}</p></div> : <p role="status">{c.status === "checking" ? "연결을 확인하고 모델 목록을 받는 중입니다." : `연결됨. ${when(c.checkedAt)}에 확인했습니다.`}</p>}
      <Toggles name={c.name} list={c.models} flip={(id, on) => flip({ ...d, connections: d.connections.map((x) => (x.id === c.id ? { ...x, models: turn(x.models, id, on) } : x)) }, () => put(`/ai/connections/${c.id}/models`, { id, on }))} drop={async (id) => { await del(`/ai/connections/${c.id}/models?id=${encodeURIComponent(id)}`); await l.load(); }} />
      {c.provider !== "chatgpt" && <details><summary>목록에 없는 모델 추가</summary><Form className="row" key={c.models.length} run={async (f) => { await post(`/ai/connections/${c.id}/models`, { id: f.id }); await l.load(); }}><Field label="모델 ID"><input name="id" required maxLength={150} /></Field><button className="btn"><PlusIcon />추가</button></Form></details>}</section>)}
    {!!d.server.length && <section className="panelbox"><h2><ServerIcon />서버가 제공하는 모델</h2><p className="muted">소유자의 키로 쓰며, 비용은 내 월 한도에서 나갑니다.</p><Toggles name="서버가 제공하는 모델" list={d.server} flip={(id, on) => flip({ ...d, server: turn(d.server, id, on) }, () => put("/ai/server-models", { id, on }))} /></section>}
    <Defaults d={d} save={(v) => flip({ ...d, groups: d.groups.map((g) => ({ ...g, own: v[g.id] ?? "" })) }, () => put("/ai/defaults", { defaults: v }).then(() => toast("기본 모델을 저장했습니다.")))} />
    {add && <Add d={d} first={add} close={() => setAdd(undefined)} done={async () => { setAdd(undefined); await l.load(); }} />}
    {hello && <Dialog title="ChatGPT 요금제를 사용합니다" close={() => setHello(false)}><div className="stack"><p>이 연결의 모델을 고르면 ChatGPT 요금제의 사용량을 씁니다. 요청에 필요한 원고 일부와 설정이 OpenAI로 전송됩니다.</p><p className="muted">이 앱이 쓸 수 있는 양은 <a className="link" href={USAGE} rel="noreferrer" target="_blank">ChatGPT 설정의 사용량</a>에서 정합니다. 로그인 정보는 암호화해 저장하지만, 서버를 관리하는 소유자는 서버 파일로 풀 수 있습니다.</p><button className="btn main" onClick={() => setHello(false)}>확인</button></div></Dialog>}
    {swap && <Dialog title={`${swap.name} 키 바꾸기`} close={() => setSwap(undefined)}><Form className="stack" run={async (f) => { await put(`/ai/connections/${swap.id}/key`, { key: f.key }); setSwap(undefined); await l.load(); }}><Field label="새 키" hint="지금 키는 지워집니다. 켜 둔 모델은 그대로 둡니다."><input name="key" type="password" autoComplete="off" required={swap.provider !== "compatible"} maxLength={500} /></Field><button className="btn main">바꾸기</button></Form></Dialog>}
  </div></main>;
}
function Toggles({ name, list, flip, drop }: { name: string; list: Listed[]; flip: (id: string, on: boolean) => void; drop?: (id: string) => Promise<void> }) {
  const [q, setQ] = useState(""), on = list.filter((m) => m.on), find = q.trim().toLowerCase(), show = list.filter((m) => !find || `${m.id} ${m.name}`.toLowerCase().includes(find)); if (!list.length) return null;
  return <div className="stack"><p><ListChecksIcon /> {on.length ? `켠 모델 ${on.length}개: ${on.map((m) => m.name).join(", ")}` : "켠 모델이 없습니다. 쓸 모델을 켜세요."}</p>
    {list.length > 12 && <Field label={`모델 ${list.length}개에서 찾기`}><input type="search" value={q} onChange={(e) => setQ(e.target.value)} /></Field>}
    <ul className="plain models" tabIndex={0} aria-label={`${name} 모델 목록`}>{show.map((m) => <li key={m.id} className="row between"><label className="check"><input type="checkbox" role="switch" checked={m.on} onChange={(e) => flip(m.id, e.target.checked)} /><span>{m.name}{m.kind === "image" && " (이미지)"}<br /><small className="muted">{[m.name !== m.id && m.id, m.in !== undefined && `100만 토큰당 $${m.in} / $${m.out}`, m.manual && "직접 추가함"].filter(Boolean).join(", ")}</small></span></label>{m.manual && drop && <Act className="link" aria-label={`${m.name} 빼기`} run={() => drop(m.id)}>빼기</Act>}</li>)}</ul>{!show.length && <p className="muted">찾는 모델이 없습니다.</p>}</div>;
}
function Defaults({ d, save }: { d: Data; save: (v: Record<string, string>) => void }) {
  const now = Object.fromEntries(d.groups.filter((g) => g.own).map((g) => [g.id, g.own])), fit = (id: string) => d.models.filter((m) => m.groups.includes(id)), text = d.groups.filter((g) => g.kind === "text");
  return <section className="panelbox"><h2><CpuIcon />작업별 기본 모델</h2><p className="muted">내 모든 작품에 적용됩니다. 작품마다 다르게 쓰려면 그 작품의 설정에서 고르세요. 작업마다 할 수 있는 모델만 보입니다.</p>
    <div className="form"><Field full label="글 작업을 한 번에 바꾸기"><select value="" onChange={(e) => { const m = d.models.find((x) => x.id === e.target.value); if (m) save({ ...now, ...Object.fromEntries(text.filter((g) => m.groups.includes(g.id)).map((g) => [g.id, m.id])) }); }}><option value="">모델 고르기</option>{fit("write").map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></Field>
      {d.groups.map((g) => <Field key={g.id} label={g.name}><select value={g.own} onChange={(e) => save({ ...now, [g.id]: e.target.value })}><option value="">서버 기본값 ({g.fallback}{!g.fallbackReady && ", 쓸 수 없음"})</option>{fit(g.id).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></Field>)}</div></section>;
}
function Add({ d, first, close, done }: { d: Data; first: string; close: () => void; done: () => Promise<void> }) {
  const [p, setP] = useState(first), v = d.vendors.find((x) => x.id === p)!, free = p === "compatible";
  return <Dialog title="API 키 입력" close={close}><Form className="stack" run={async (f) => { await post("/ai/connections", { provider: p, name: f.name, url: f.url ?? "", key: f.key }); await done(); }}>
    <Field label="제공사"><select value={p} onChange={(e) => setP(e.target.value)}>{d.vendors.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
    {free && <Field label="주소" hint={`OpenAI와 같은 형식을 받는 서버의 주소입니다. 보통 /v1로 끝납니다.${d.owner ? " 이 서버의 Ollama는 http://localhost:11434/v1입니다." : " 공개된 https 주소만 연결할 수 있습니다."}`}><input name="url" type="url" required maxLength={300} placeholder="https://" /></Field>}
    <Field label={free ? "API 키(없으면 비움)" : "API 키"}><input name="key" type="password" autoComplete="off" required={!free} maxLength={500} /></Field>
    <Field label="이름(선택)" hint="모델 이름 뒤에 붙어 어느 연결인지 구분합니다."><input name="name" maxLength={40} placeholder={`내 ${v.name}`} /></Field>
    <p className="muted">{v.keys && <><a className="link" href={v.keys} rel="noreferrer" target="_blank">{v.name} 키 만들기</a>. </>}키는 암호화해 저장하고 다시 보여 주지 않습니다. 다만 서버를 관리하는 소유자는 서버 파일로 키를 풀 수 있습니다. 이 작업실 전용 키를 만들고 제공사에서 지출 한도를 걸어 두세요.</p>
    <p className="muted">이 연결의 모델을 고르면 요청에 필요한 원고 일부와 설정이 그 제공사로 전송됩니다.</p>
    <button className="btn main">연결</button></Form></Dialog>;
}
