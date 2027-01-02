"use client";
import { api, del, post, usd, when } from "./api.ts";
import { Act, Field, Form, Loading, toast, useGet } from "./parts.tsx";
import { Top } from "./home.tsx";
import { passkeyRegister } from "./login.tsx";
import { ChevronLeftIcon, CircleDollarSignIcon, FingerprintIcon, KeyRoundIcon, LogOutIcon, MonitorSmartphoneIcon, Trash2Icon, UserRoundIcon } from "lucide-react";

/** 기기 이름은 브라우저가 보낸 값에서 읽는다. 정확하지 않을 수 있다. */
const device = (ua: string | null) => { const u = ua ?? "", os = /iPhone|iPad/.exec(u)?.[0] ?? (/Android/.test(u) ? "Android" : /Mac OS X/.test(u) ? "Mac" : /Windows/.test(u) ? "Windows" : /Linux/.test(u) ? "Linux" : "알 수 없는 기기"); return `${os}, ${/Edg\//.test(u) ? "Edge" : /Chrome\//.test(u) ? "Chrome" : /Firefox\//.test(u) ? "Firefox" : /Safari\//.test(u) ? "Safari" : "알 수 없는 브라우저"}`; };
export function Account() {
  const me = useGet("/me"), ses = useGet<{ id: string; userAgent: string | null; createdAt: string; updatedAt: string; current: boolean }[]>("/me/sessions"), use = useGet("/usage").data;
  if (!me.data || !ses.data) return <main className="home"><Top title="내 계정" /><div className="wrap"><Loading error={me.error ?? ses.error} retry={me.load} /></div></main>;
  const m = me.data;
  return <main className="home"><Top title="내 계정"><a className="btn" href="/"><ChevronLeftIcon />내 작품으로</a></Top><div className="wrap stack">
    <section className="panelbox"><h2><UserRoundIcon />계정</h2><p>{m.name}, {m.email}</p></section>
    {use && <section className="panelbox"><h2><CircleDollarSignIcon />이번 달 AI 비용</h2><progress className="meter" value={use.spent} max={Math.max(1, use.limit)} aria-label="한도 대비 사용량" /><p>한도 {usd(use.limit)} 가운데 {usd(use.spent)} 사용</p>{use.own > 0 && <p className="muted">내 키로 쓴 {usd(use.own)}는 한도에 넣지 않습니다. 가격을 모르는 모델은 빠진 금액입니다.</p>}{!!use.byTask.length && <table><thead><tr><th>작업</th><th>횟수</th><th>비용</th></tr></thead><tbody>{use.byTask.map((t: any) => <tr key={t.task}><td>{t.name}</td><td>{t.n}</td><td>{usd(t.cost)}</td></tr>)}</tbody></table>}</section>}
    <section className="panelbox"><h2><MonitorSmartphoneIcon />로그인된 기기</h2><ul className="lines">{ses.data.map((s) => <li key={s.id}><span>{device(s.userAgent)}{s.current && <b> 지금 이 기기</b>}<br /><span className="muted">로그인 {when(s.createdAt)}</span></span>{!s.current && <Act run={async () => { await del(`/me/sessions/${s.id}`); await ses.load(); toast("그 기기에서 로그아웃했습니다."); }}><LogOutIcon />로그아웃</Act>}</li>)}</ul>
      <div className="row"><Act disabled={ses.data.length < 2} run={async () => { await post("/me/sessions/clear", {}); await ses.load(); toast("다른 기기에서 모두 로그아웃했습니다."); }}>다른 기기 모두 로그아웃</Act><Act run={async () => { await post("/me/sessions/clear", { all: true }); location.assign("/login"); }}>이 기기까지 모두 로그아웃</Act></div></section>
    <section className="panelbox"><h2><FingerprintIcon />패스키</h2>{m.passkeys.length ? <ul className="lines">{m.passkeys.map((p: any, i: number) => <li key={p.id}><span>{p.name || `패스키 ${i + 1}`}<br /><span className="muted">등록 {when(p.createdAt)}</span></span><Act run={async () => { await del(`/me/passkeys/${p.id}`); await me.load(); }}><Trash2Icon />지우기</Act></li>)}</ul> : <p className="muted">등록한 패스키가 없습니다.</p>}<Act run={async () => { await passkeyRegister(); await me.load(); toast("이 기기의 패스키를 등록했습니다."); }}><FingerprintIcon />이 기기에 패스키 추가</Act></section>
    {m.hasPassword && <section className="panelbox"><h2><KeyRoundIcon />비밀번호 변경</h2><Form className="form" run={async (d) => { await api("POST", "/me/password", { current: d.current, next: d.next }); await ses.load(); toast("비밀번호를 바꾸고 다른 기기에서 로그아웃했습니다."); }}><Field label="현재 비밀번호"><input name="current" type="password" autoComplete="current-password" required /></Field><Field label="새 비밀번호" hint="12자 이상"><input name="next" type="password" minLength={12} autoComplete="new-password" required /></Field><button className="btn">변경</button></Form></section>}
  </div></main>;
}
