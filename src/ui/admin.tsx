"use client";
import { useState } from "react";
import { del, patch, post, put, usd, when } from "./api.ts";
import { Act, Dialog, Field, Form, Loading, toast, useGet } from "./parts.tsx";
import { Top } from "./home.tsx";
import { ActivityIcon, ChevronLeftIcon, CircleDollarSignIcon, CopyIcon, CpuIcon, PlusIcon, RefreshCwIcon, UserPlusIcon, UsersIcon } from "lucide-react";

type U = { id: string; name: string; email: string; role: string; status: string; limit: number; spent: number };
const micros = (s: string) => { const n = Number(s); if (!(n >= 0) || s.trim() === "") throw new Error("0 이상의 금액을 입력하세요."); return Math.round(n * 1e6); }, gb = (n: number) => `${(n / 1024 ** 3).toFixed(1)}GB`;
function Link({ url, close, what }: { url: string; close: () => void; what: string }) {
  return <Dialog title={what} close={close}><div className="stack"><Field label="한 번만 쓸 수 있는 링크" hint="지금만 볼 수 있습니다. 받을 사람에게 직접 보내세요."><input readOnly value={url} onFocus={(e) => e.target.select()} /></Field><Act className="btn main" run={async () => { await navigator.clipboard.writeText(url); toast("링크를 복사했습니다."); }}><CopyIcon />복사</Act></div></Dialog>;
}
export function Admin() {
  const u = useGet<{ users: U[]; invites: { id: string; limit: number; expiresAt: number }[]; globalLimit: number }>("/admin/users"), use = useGet("/usage").data, st = useGet("/admin/status"), [link, setLink] = useState<{ url: string; what: string }>(), [edit, setEdit] = useState<U>(), [inv, setInv] = useState(false);
  if (!u.data) return <main className="home"><Top title="사용량과 초대"><a className="btn" href="/"><ChevronLeftIcon />내 작품으로</a></Top><div className="wrap"><Loading error={u.error} retry={u.load} /></div></main>;
  const d = u.data, s = st.data;
  return <main className="home"><Top title="사용량과 초대"><a className="btn" href="/"><ChevronLeftIcon />내 작품으로</a></Top><div className="wrap stack">
    <section className="panelbox"><h2><CircleDollarSignIcon />이번 달 AI 비용</h2>{use && <><progress className="meter" value={use.all} max={Math.max(1, d.globalLimit)} aria-label="전체 한도 대비 사용량" /><p>전체 한도 {usd(d.globalLimit)} 가운데 {usd(use.all)} 사용. 진행 중인 작업의 예약액을 포함합니다.</p></>}
      <Form className="row end" key={d.globalLimit} run={async (f) => { await put("/admin/global-limit", { limit: micros(f.limit) }); await u.load(); toast("전체 한도를 바꿨습니다."); }}><Field label="전체 월 한도(달러)"><input name="limit" type="number" min={0} step="0.01" defaultValue={d.globalLimit / 1e6} required /></Field><button className="btn">변경</button></Form>
      <p className="muted">한도는 이 앱이 계산한 금액 기준입니다. 제공사 콘솔의 지출 한도도 함께 설정하세요.</p></section>
    <section className="panelbox"><div className="row between"><h2><UsersIcon />사용자</h2><button className="btn main" onClick={() => setInv(true)}><UserPlusIcon />초대 링크 만들기</button></div>
      <ul className="lines">{d.users.map((x) => <li key={x.id}><span>{x.name} {x.role === "owner" && "(소유자)"}{x.status === "suspended" && <b className="secret"> 정지됨</b>}<br /><span className="muted">{x.email}</span></span><span>{usd(x.limit)} 가운데 {usd(x.spent)}</span><button className="btn" aria-label={`${x.name} 관리`} onClick={() => setEdit(x)}>관리</button></li>)}</ul>
      {!!d.invites.length && <><h3>아직 쓰지 않은 초대</h3><ul className="lines">{d.invites.map((i) => <li key={i.id}><span>월 한도 {usd(i.limit)}, {when(i.expiresAt)}까지</span><Act run={async () => { await del(`/admin/invites/${i.id}`); await u.load(); }}>취소</Act></li>)}</ul></>}</section>
    <section className="panelbox"><div className="row between"><h2><ActivityIcon />상태</h2><Act run={st.load}><RefreshCwIcon />다시 확인</Act></div>{!s ? <Loading error={st.error} /> : <dl className="state">
      <dt>작업자</dt><dd>{s.worker.ok ? "동작 중" : <b className="secret">멈춤. AI 작업과 백업이 진행되지 않습니다.</b>}{s.queued > 0 && ` 대기 ${s.queued}건`}</dd>
      <dt>DB 사본</dt><dd>{s.backup.db ? `${when(s.backup.db.at)} ${s.backup.db.ok ? "성공" : `실패: ${s.backup.db.error ?? ""}`}` : "아직 없음"}{s.backup.dbLate && <b className="secret"> 확인 필요</b>}</dd>
      <dt>외부 백업</dt><dd>{s.backup.external ? `${when(s.backup.external.at)} ${s.backup.external.ok ? "성공" : `실패: ${s.backup.external.error ?? ""}`}` : "설정하지 않음"}{s.backup.externalLate && <b className="secret"> 확인 필요</b>}</dd>
      <dt>디스크</dt><dd>{gb(s.disk.free)} 남음 / {gb(s.disk.total)}{s.disk.low && <b className="secret"> 부족</b>}</dd>
      <dt>AI 제공사</dt><dd>{s.fake ? <b className="secret">시험용 AI로 동작 중입니다. 실제 답이 아닙니다.</b> : Object.entries({ anthropic: "Claude", openai: "OpenAI", google: "Gemini", openrouter: "OpenRouter" }).map(([k, n]) => `${n} ${s.providers[k] ? "키 있음" : "키 없음"}`).join(", ")}</dd>
      <dt>최근 7일 오류</dt><dd>{s.errors.length ? <ul className="plain">{s.errors.map((e: any, i: number) => <li key={i}>{e.provider} {e.n}건, {when(e.last)}. {e.message}</li>)}</ul> : "없음"}</dd>
      <dt>실패한 작업</dt><dd>{s.failed.length ? <ul className="plain">{s.failed.slice(0, 8).map((f: any) => <li key={f.id}>{when(f.at)} {f.name}. {f.message}</li>)}</ul> : "없음"}</dd></dl>}</section>
    <Models />
    {inv && <Dialog title="초대 링크 만들기" close={() => setInv(false)}><Form className="stack" run={async (f) => { const r = await post("/admin/invites", { limit: micros(f.limit) }); setInv(false); setLink({ url: r.url, what: "초대 링크" }); await u.load(); }}><Field label="월 한도(달러)"><input name="limit" type="number" min={0} step="0.01" defaultValue={20} required autoFocus /></Field><p className="muted">링크는 72시간 동안 한 사람만 쓸 수 있습니다. 소유자는 서버 파일을 직접 열어 원고를 볼 수 있다는 사실이 초대 화면에 안내됩니다.</p><button className="btn main">만들기</button></Form></Dialog>}
    {link && <Link {...link} close={() => setLink(undefined)} />}
    {edit && <Dialog title={`${edit.name} 관리`} close={() => setEdit(undefined)}><div className="stack"><Form className="row end" run={async (f) => { await patch(`/admin/users/${edit.id}`, { limit: micros(f.limit) }); await u.load(); setEdit(undefined); toast("한도를 바꿨습니다."); }}><Field label="월 한도(달러)"><input name="limit" type="number" min={0} step="0.01" defaultValue={edit.limit / 1e6} required /></Field><button className="btn main">변경</button></Form>
      {edit.role !== "owner" ? <div className="row"><Act run={async () => { const r = await post(`/admin/users/${edit.id}/recovery`); setEdit(undefined); setLink({ url: r.url, what: `${edit.name} 복구 링크` }); }}>복구 링크 만들기</Act>
        {edit.status === "active" ? <Act className="btn bad" run={async () => { if (!confirm(`${edit.name} 계정을 정지할까요? 바로 로그아웃되고 진행 중인 AI 작업이 멈춥니다. 원고는 그대로 남습니다.`)) return; await patch(`/admin/users/${edit.id}`, { status: "suspended" }); await u.load(); setEdit(undefined); }}>정지</Act> : <Act run={async () => { await patch(`/admin/users/${edit.id}`, { status: "active" }); await u.load(); setEdit(undefined); }}>정지 풀기</Act>}</div>
        : <p className="muted">소유자 계정 복구는 서버에서 <code>node scripts/owner.ts recover</code>로 합니다.</p>}</div></Dialog>}
  </div></main>;
}
type M = { id: string; provider: string; name: string; kind: "text" | "image"; in: number; cacheRead: number; cacheWrite: number; out: number; imageOut?: number; search: number };
function Models() {
  const { data, error, load } = useGet<{ models: M[]; defaults: Record<string, string>; groups: { id: string; name: string; kind: string }[]; extra: string[]; ready: Record<string, boolean> }>("/admin/models"), [add, setAdd] = useState(false);
  if (!data) return <section className="panelbox"><h2><CpuIcon />AI 모델</h2><Loading error={error} /></section>;
  const extra = data.models.filter((m) => data.extra.includes(m.id));
  return <section className="panelbox"><h2><CpuIcon />AI 모델</h2><p className="muted">작업마다 기본으로 쓸 모델입니다. 바꾸면 바로 적용되고, 작품 설정에서 따로 고를 수 있습니다.</p>
    <Form className="form" key={JSON.stringify(data.defaults)} run={async (d) => { await put("/admin/models", { defaults: d }); await load(); toast("기본 모델을 저장했습니다."); }}>{data.groups.map((g) => <Field key={g.id} label={g.name}><select name={g.id} defaultValue={data.defaults[g.id]}>{data.models.filter((m) => m.kind === g.kind && (data.ready[m.provider] || m.id === data.defaults[g.id])).map((m) => <option key={m.id} value={m.id}>{m.name}{data.ready[m.provider] ? "" : " (쓸 수 없음)"}</option>)}</select></Field>)}<div className="full"><button className="btn main">기본 모델 저장</button></div></Form>
    <details><summary>모델과 가격</summary><div className="scrollx" tabIndex={0} role="region" aria-label="모델 가격표"><table><thead><tr><th>모델</th><th>입력</th><th>캐시 읽기</th><th>출력</th><th></th></tr></thead><tbody>{data.models.map((m) => <tr key={m.id}><td>{m.name}<br /><small>{m.id}</small></td><td>${m.in}</td><td>${m.cacheRead}</td><td>${m.imageOut ?? m.out}</td><td>{data.extra.includes(m.id) && <Act run={async () => { await put("/admin/models", { defaults: Object.fromEntries(Object.entries(data.defaults).filter(([, v]) => v !== m.id)), extra: extra.filter((x) => x.id !== m.id) }); await load(); }}>빼기</Act>}</td></tr>)}</tbody></table></div><p className="muted">100만 토큰당 달러입니다. 제공사가 가격을 바꾸면 같은 ID로 다시 추가해 고치세요.</p><button className="btn" onClick={() => setAdd(true)}><PlusIcon />모델 추가</button></details>
    {add && <Dialog title="모델 추가" close={() => setAdd(false)}><Form className="form" run={async (d) => { const n = (k: string) => Number(d[k] || 0), m = { id: d.id.trim(), provider: d.provider, name: d.name.trim(), kind: d.kind, in: n("in"), cacheRead: n("cacheRead"), cacheWrite: n("cacheWrite"), out: n("out"), ...(d.kind === "image" ? { imageOut: n("imageOut") } : {}) }; await put("/admin/models", { defaults: data.defaults, extra: [...extra.filter((x) => x.id !== m.id), m] }); await load(); setAdd(false); }}>
      <Field label="모델 ID"><input name="id" required /></Field><Field label="표시 이름"><input name="name" required /></Field><Field label="제공사"><select name="provider"><option value="anthropic">Claude</option><option value="openai">OpenAI</option><option value="google">Gemini</option><option value="openrouter">OpenRouter</option></select></Field><Field label="종류"><select name="kind"><option value="text">글</option><option value="image">이미지</option></select></Field>
      {[["in", "입력"], ["cacheRead", "캐시 읽기"], ["cacheWrite", "캐시 쓰기"], ["out", "출력"], ["imageOut", "이미지 출력"]].map(([k, l]) => <Field key={k} label={`${l} (100만 토큰당 달러)`}><input name={k} type="number" min={0} max={1000} step="any" defaultValue={k === "imageOut" ? 0 : undefined} required /></Field>)}<p className="muted full">OpenRouter는 openrouter.ai/models에 적힌 ID를 넣습니다. 입력과 출력 가격은 상한으로도 쓰여, 그보다 비싼 서버로는 보내지 않습니다.</p><div className="full"><button className="btn main">추가</button></div></Form></Dialog>}
  </section>;
}
