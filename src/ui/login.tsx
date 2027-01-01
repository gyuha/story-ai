"use client";
import { useEffect, useState, type ReactNode } from "react";
import { browserSupportsWebAuthn, startAuthentication, startRegistration } from "@simplewebauthn/browser";
import { api, ApiError, get, post } from "./api.ts";
import { Act, Field, Form, Loading } from "./parts.tsx";
import { FingerprintIcon } from "lucide-react";

const cancelled = (e: unknown) => (e instanceof ApiError ? e : new ApiError(0, "passkey", "패스키 확인이 취소됐거나 이 기기에서 쓸 수 없습니다. 다시 시도하세요."));
export async function passkeyLogin() {
  const o = await get("/auth/passkey/generate-authenticate-options", { stay: true });
  let response; try { response = await startAuthentication({ optionsJSON: o }); } catch (e) { throw cancelled(e); }
  await post("/auth/passkey/verify-authentication", { response }, { stay: true }).catch(() => { throw new ApiError(401, "login_failed", "이 패스키로 로그인할 수 없습니다. 정지된 계정이거나 지워진 패스키일 수 있습니다."); });
}
export async function passkeyRegister(context?: object) {
  const o = await get(`/auth/passkey/generate-register-options${context ? `?context=${encodeURIComponent(JSON.stringify(context))}` : ""}`, { stay: true });
  let response; try { response = await startRegistration({ optionsJSON: o }); } catch (e) { throw cancelled(e); }
  await post("/auth/passkey/verify-registration", { response }, { stay: true });
}
/** 다른 사이트로 보내는 주소는 무시한다. */
const next = () => { const n = new URLSearchParams(location.search).get("next") ?? "/"; return /^\/(?![/\\])/.test(n) ? n : "/"; };
const Gate = ({ title, children }: { title: string; children: ReactNode }) => <main className="gate"><h1>{title}</h1>{children}</main>;

export function Login() {
  const [err, set] = useState("");
  const pass = async () => { set(""); try { await passkeyLogin(); location.assign(next()); } catch (e) { set((e as Error).message); } };
  return <Gate title="웹소설 작업실">
    <Act className="btn main" run={pass}><FingerprintIcon />패스키로 로그인</Act>{err && <p className="err" role="alert">{err}</p>}
    <Form className="stack" run={async (d) => { await post("/auth/sign-in/email", { email: d.email, password: d.password }, { stay: true }); location.assign(next()); }}>
      <Field label="이메일"><input name="email" type="email" autoComplete="username" required /></Field>
      <Field label="비밀번호"><input name="password" type="password" autoComplete="current-password" required /></Field>
      <button className="btn">비밀번호로 로그인</button>
    </Form>
    <p className="muted">초대받은 사람만 쓸 수 있습니다. 로그인할 수 없다면 초대한 사람에게 복구 링크를 요청하세요.</p>
  </Gate>;
}

type Access = { purpose: "invite" | "recovery" | "owner_setup"; email: string | null; passkeyOnly: boolean };
export function Join() {
  const [token, setToken] = useState(""), [a, set] = useState<Access>(), [error, setError] = useState<ApiError>(), [err, say] = useState(""), [read, setRead] = useState(false), [who, setWho] = useState({ name: "", email: "" });
  useEffect(() => { const t = location.hash.slice(1); setToken(t); api<Access>("POST", "/access", { token: t }, { stay: true }).then(set, setError); }, []);
  if (error) return <Gate title="링크를 쓸 수 없습니다"><p role="alert">{error.message}</p><a className="link" href="/login">로그인으로 가기</a></Gate>;
  if (!a) return <Gate title="웹소설 작업실"><Loading /></Gate>;
  const fresh = a.purpose !== "recovery", ok = !fresh || (who.name.trim() && /^\S+@\S+\.\S+$/.test(who.email) && (read || a.purpose === "owner_setup"));
  const pass = async () => {
    say(""); try { await passkeyRegister({ token, ...who }); await get("/me", { stay: true }).catch(passkeyLogin); location.assign("/"); } catch (e) { say((e as Error).message); }
  };
  return <Gate title={{ invite: "초대받은 작업실에 가입", recovery: "계정 복구", owner_setup: "소유자 등록" }[a.purpose]}>
    {fresh ? <div className="stack">
      <Field label="이름"><input value={who.name} maxLength={50} autoComplete="name" onChange={(e) => setWho({ ...who, name: e.target.value })} /></Field>
      <Field label="이메일"><input type="email" value={who.email} autoComplete="username" onChange={(e) => setWho({ ...who, email: e.target.value })} /></Field>
    </div> : <p>{a.email} 계정의 로그인 수단을 새로 등록합니다. 이전 패스키, 비밀번호, 로그인은 모두 지워집니다.</p>}
    {a.purpose === "invite" && <section className="panelbox"><h2>가입하기 전에</h2>
      <ul className="plain"><li>서버를 관리하는 소유자는 서버 파일을 직접 열어 원고를 볼 수 있습니다. 화면에는 다른 사람의 원고를 여는 기능이 없습니다.</li>
        <li>AI 기능을 쓰면 요청에 필요한 원고 일부와 설정이 고른 제공사로 전송됩니다. 쓰지 않으면 보내지 않습니다.</li>
        <li>보존 방침: <a className="link" href="https://privacy.claude.com/en/collections/10663361-commercial-customers" rel="noreferrer" target="_blank">Anthropic</a>, <a className="link" href="https://developers.openai.com/api/docs/guides/your-data" rel="noreferrer" target="_blank">OpenAI</a>, <a className="link" href="https://aistudio.google.com/docs/terms" rel="noreferrer" target="_blank">Google</a>, <a className="link" href="https://openrouter.ai/docs/features/privacy-and-logging" rel="noreferrer" target="_blank">OpenRouter</a></li>
        <li>이름에 OpenRouter가 붙은 모델을 고르면 중계 회사인 OpenRouter를 거쳐, 그 모델을 돌리는 다른 회사의 서버로 전송됩니다.</li>
        <li>요청 내용은 이 서버에 90일 동안 보관한 뒤 지웁니다. 비용과 참고 목록은 남습니다.</li></ul>
      <label className="check"><input type="checkbox" checked={read} onChange={(e) => setRead(e.target.checked)} /><span>읽었습니다</span></label></section>}
    <Act className="btn main" disabled={!ok} run={pass}><FingerprintIcon />패스키 등록</Act>{err && <p className="err" role="alert">{err}</p>}
    {!a.passkeyOnly && <details><summary>패스키 대신 비밀번호 쓰기</summary>
      <Form className="stack" run={async (d) => { if (d.password !== d.again) throw new Error("비밀번호가 서로 다릅니다."); if (!ok) throw new Error("이름과 이메일을 입력하고 안내를 확인하세요."); await post("/join", { token, ...who, password: d.password }, { stay: true }); location.assign("/"); }}>
        <Field label="비밀번호" hint="12자 이상"><input name="password" type="password" minLength={12} autoComplete="new-password" required /></Field>
        <Field label="비밀번호 다시 입력"><input name="again" type="password" minLength={12} autoComplete="new-password" required /></Field>
        <button className="btn">비밀번호로 등록</button></Form></details>}
  </Gate>;
}
export const canPasskey = () => browserSupportsWebAuthn();
