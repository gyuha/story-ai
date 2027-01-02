"use client";
import { useState } from "react";
import { ago, api, del, num, patch, pic, post, usd, when } from "./api.ts";
import { Act, Dialog, Field, Form, Loading, toast, useGet } from "./parts.tsx";
import { drafts } from "./saver.ts";
import { RunLive } from "./run.tsx";
import { ArchiveIcon, ArchiveRestoreIcon, BookOpenIcon, ChevronLeftIcon, CpuIcon, FileUpIcon, GaugeIcon, LightbulbIcon, LogOutIcon, PenLineIcon, SparklesIcon, Trash2Icon, Undo2Icon, UserRoundIcon } from "lucide-react";

type Row = { id: string; title: string; archived: boolean; updatedAt: number; cover: string | null; episodes: number; last: { id: string; no: number; title: string; line: string; updatedAt: number } | null };
export async function logout() {
  const left = drafts(); if (left.length && !confirm("아직 서버에 저장되지 않은 글이 이 브라우저에 있습니다. 로그아웃하면 지워집니다. 계속할까요?")) return;
  await post("/auth/sign-out", {}, { stay: true }); for (const k of left) localStorage.removeItem(k); location.assign("/login");
}
export function Top({ title, children }: { title: string; children?: React.ReactNode }) { return <div className="top"><h1>{title}</h1><nav className="row" aria-label="계정 메뉴">{children}</nav></div>; }

export function Home() {
  const { data, error, load } = useGet<Row[]>("/works"), me = useGet("/me").data, [open, setOpen] = useState<"" | "blank" | "idea" | "import">("");
  const live = data?.filter((w) => !w.archived) ?? [], [top, ...rest] = live, old = data?.filter((w) => w.archived) ?? [];
  const line = (w: Row) => <li className="w" key={w.id}><a href={`/w/${w.id}`}><span className="mini" aria-hidden>{w.cover ? <img src={pic(w.id, w.cover, 160)} alt="" /> : <BookOpenIcon />}</span><b>{w.title}</b></a><span>{w.episodes ? `${num(w.episodes)}화까지 씀` : "기획 중"}</span><span>{ago(w.updatedAt)}</span>
    {w.archived ? <Act run={async () => { await patch(`/works/${w.id}`, { archived: false }); await load(); }}><ArchiveRestoreIcon />다시 꺼내기</Act> : <Act run={async () => { await patch(`/works/${w.id}`, { archived: true }); await load(); toast(`‘${w.title}’을 보관했습니다.`); }}><ArchiveIcon />보관</Act>}</li>;
  return <main className="home"><Top title="내 작품"><a className="btn" href="/trash"><Trash2Icon />휴지통</a><a className="btn" href="/ai"><CpuIcon />내 AI</a><a className="btn" href="/account"><UserRoundIcon />내 계정</a>{me?.role === "owner" && <a className="btn" href="/admin"><GaugeIcon />사용량과 초대</a>}<Act run={logout}><LogOutIcon />로그아웃</Act></Top>
    <div className="wrap">{!data ? <Loading error={error} retry={load} /> : <>
      {top ? <section className="resume" aria-label="최근 작품"><Stars /><span className="cover">{top.cover ? <img src={pic(top.id, top.cover, 400)} alt={`${top.title} 표지`} /> : <span className="nocover" aria-hidden>{top.title}</span>}</span>
        <div className="txt"><h2>{top.title}</h2>{top.last && <p className="muted">{top.last.no}화 {top.last.title === `${top.last.no}화` ? "" : `${top.last.title}, `}{ago(top.last.updatedAt)}까지 씀</p>}{top.last?.line && <blockquote>{top.last.line}</blockquote>}
          <div className="row"><a className="btn main" href={top.last ? `/w/${top.id}/write/${top.last.id}` : `/w/${top.id}`}><PenLineIcon />이어서 쓰기</a><Act run={async () => { await patch(`/works/${top.id}`, { archived: true }); await load(); toast(`‘${top.title}’을 보관했습니다.`); }}><ArchiveIcon />보관</Act></div></div></section>
        : <p>아직 작품이 없습니다. 아래에서 첫 작품을 시작하세요.</p>}
      {!!rest.length && <section className="works"><h2>다른 작품</h2><ul>{rest.map(line)}</ul></section>}
      {!!old.length && <details className="works"><summary>보관한 작품 {old.length}개</summary><ul>{old.map(line)}</ul></details>}
      <section className="start"><h2>새 작품</h2><div className="row starts"><button className="btn" onClick={() => setOpen("blank")}><span className="tile" data-sec="write" aria-hidden><PenLineIcon /></span>빈 원고로 시작</button><button className="btn" onClick={() => setOpen("idea")}><span className="tile" data-sec="plot" aria-hidden><LightbulbIcon /></span>아이디어로 시작</button><button className="btn" onClick={() => setOpen("import")}><span className="tile" data-sec="bible" aria-hidden><FileUpIcon /></span>기존 원고 가져오기</button></div></section>
      {me && <p className="muted" style={{ marginTop: 34 }}>이번 달 AI 비용 {usd(me.spent)} / 한도 {usd(me.limit)}</p>}</>}
    </div>
    {open === "blank" && <Dialog title="빈 원고로 시작" close={() => setOpen("")}><Form className="stack" run={async (d) => { const r = await post("/works", { title: d.title }); location.assign(`/w/${r.id}/write/${r.episodeId}`); }}><Field label="작품 제목" hint="나중에 바꿀 수 있습니다."><input name="title" required maxLength={200} autoFocus /></Field><button className="btn main">시작</button></Form></Dialog>}
    {open === "idea" && <Idea close={() => { setOpen(""); void load(); }} />}
    {open === "import" && <Import close={() => setOpen("")} done={(id) => location.assign(`/w/${id}`)} />}
  </main>;
}

/** 첫 화면의 밤 띠를 꾸미는 별자리. 뜻은 없다. */
const Stars = () => <svg className="stars" viewBox="0 0 340 370" preserveAspectRatio="xMaxYMid slice" aria-hidden><path d="M70 96 158 52 236 118 306 74M236 118 204 226 288 290" fill="none" stroke="#fff" strokeOpacity=".28" />
  {[["#ff64c8", 158, 52, 12], ["#62aef0", 236, 118, -8], ["#dd5b00", 204, 226, 6], ["#2a9d99", 306, 74, 18], ["#d6b6f6", 288, 290, -14]].map(([c, x, y, r]) => <rect key={c} x={-13} y={-13} width={26} height={26} rx={7} fill={c as string} transform={`translate(${x} ${y}) rotate(${r})`} />)}
  {[[70, 96, 3], [110, 180, 1.5], [268, 30, 1.5], [150, 130, 2], [310, 190, 2], [130, 300, 2], [226, 330, 1.5], [60, 250, 1.5]].map(([x, y, r]) => <circle key={`${x}`} cx={x} cy={y} r={r} fill="#fff" />)}</svg>;

type Start = { premises: { title: string; synopsis: string }[]; characters: { name: string; description: string }[]; conflicts: { title: string; detail: string }[] };
/** 고른 것만 설정집과 플롯에 저장한다. */
function Idea({ close }: { close: () => void }) {
  const [w, setW] = useState<{ id: string; volumeId: string; episodeId: string; run: string }>(), [r, set] = useState<Start>(), [pick, setPick] = useState(0), [title, setTitle] = useState(""), [syn, setSyn] = useState(""), [off, setOff] = useState<Set<string>>(new Set());
  const flip = (k: string) => setOff((o) => { const n = new Set(o); if (!n.delete(k)) n.add(k); return n; }), choose = (s: Start, i: number) => { setPick(i); setTitle(s.premises[i]?.title ?? ""); setSyn(s.premises[i]?.synopsis ?? ""); };
  const quit = async () => { if (w) { await post(`/works/${w.id}/runs/${w.run}/cancel`).catch(() => {}); await del(`/works/${w.id}`).catch(() => {}); } close(); };
  return <Dialog title="아이디어로 시작" wide close={() => void quit()}>
    {!w && <Form className="stack" run={async (d) => {
      const n = await post("/works", { title: "새 작품" });
      try { const { runId } = await post(`/works/${n.id}/ai`, { task: "start", instruction: d.idea }); setW({ ...n, run: runId }); } catch (e) { await del(`/works/${n.id}`); throw e; }
    }}><Field label="아이디어" hint="한두 문장이면 됩니다. AI가 줄거리, 인물, 갈등 후보를 냅니다. AI 비용이 듭니다."><textarea name="idea" rows={4} required maxLength={4000} autoFocus /></Field><button className="btn main"><SparklesIcon />후보 받기</button></Form>}
    {w && !r && <RunLive work={w.id} id={w.run} quiet done={(x) => { if (x.status === "succeeded") { set(x.result); choose(x.result, 0); } }} />}
    {w && r && <Form className="stack" run={async () => {
      await patch(`/works/${w.id}`, { title: title.trim() || "새 작품", synopsis: syn });
      for (const [i, c] of r.characters.entries()) if (!off.has(`c${i}`)) await post(`/works/${w.id}/bible`, { kind: "character", name: c.name, description: c.description });
      const con = r.conflicts.filter((_, i) => !off.has(`x${i}`)); if (con.length) await patch(`/works/${w.id}/volumes/${w.volumeId}`, { outline: con.map((c) => `${c.title}: ${c.detail}`).join("\n") });
      location.assign(`/w/${w.id}/write/${w.episodeId}`);
    }}>
      <fieldset><legend>줄거리 방향</legend>{r.premises.map((p, i) => <label className="check" key={i}><input type="radio" name="premise" checked={pick === i} onChange={() => choose(r, i)} /><span><b>{p.title}</b><br />{p.synopsis}</span></label>)}</fieldset>
      <Field label="작품 제목"><input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} required /></Field><Field label="작품 줄거리"><textarea rows={4} value={syn} onChange={(e) => setSyn(e.target.value)} maxLength={5000} /></Field>
      <fieldset><legend>설정집에 넣을 인물</legend>{r.characters.map((c, i) => <label className="check" key={i}><input type="checkbox" checked={!off.has(`c${i}`)} onChange={() => flip(`c${i}`)} /><span><b>{c.name}</b><br />{c.description}</span></label>)}</fieldset>
      <fieldset><legend>1권 줄거리에 넣을 갈등</legend>{r.conflicts.map((c, i) => <label className="check" key={i}><input type="checkbox" checked={!off.has(`x${i}`)} onChange={() => flip(`x${i}`)} /><span><b>{c.title}</b><br />{c.detail}</span></label>)}</fieldset>
      <button className="btn main">고른 것으로 시작</button></Form>}
  </Dialog>;
}

type Chapter = { title: string; text: string };
export function Import({ close, done, workId }: { close: () => void; done: (id: string) => void; workId?: string }) {
  const [list, set] = useState<Chapter[]>(), [title, setTitle] = useState("");
  const join = (i: number) => set((l) => l!.flatMap((c, j) => (j === i - 1 ? [{ title: c.title, text: `${c.text}\n${l![i].title}\n${l![i].text}` }] : j === i ? [] : [c])));
  return <Dialog title="원고 가져오기" wide close={close}>
    {!list ? <Form className="stack" run={async () => { const f = (document.getElementById("file") as HTMLInputElement).files?.[0]; if (!f) throw new Error("파일을 고르세요."); const r = await api("POST", "/import/preview", undefined, { file: f }); setTitle(f.name.replace(/\.[^.]+$/, "")); set(r.chapters); }}>
      <Field label="TXT 또는 DOCX 파일" hint="20MB까지. ‘1화’, ‘제2장’처럼 제목으로 보이는 줄에서 회차를 나눕니다."><input id="file" type="file" accept=".txt,.docx,text/plain" required /></Field><button className="btn main">회차로 나눠 보기</button></Form>
      : <Form className="stack" run={async () => { const r = await post("/import", { ...(workId ? { workId } : { title }), chapters: list }); done(r.id); }}>
        {!workId && <Field label="작품 제목"><input value={title} onChange={(e) => setTitle(e.target.value)} required maxLength={200} /></Field>}
        <p>{num(list.length)}개 회차로 나눴습니다. 아직 저장하지 않았습니다. 잘못 나뉜 곳은 앞 회차와 합치고 제목을 고치세요.</p>
        <ol className="chapters">{list.map((c, i) => <li key={i}><input aria-label={`${i + 1}번째 회차 제목`} value={c.title} maxLength={200} onChange={(e) => set(list.map((x, j) => (j === i ? { ...x, title: e.target.value } : x)))} /><span className="muted">{num([...c.text.replace(/\n/g, "")].length)}자. {c.text.trim().slice(0, 60)}</span>{i > 0 && <button type="button" className="btn" onClick={() => join(i)}>앞 회차와 합치기</button>}</li>)}</ol>
        <div className="row"><button className="btn main">{num(list.length)}개 회차 가져오기</button><button type="button" className="btn" onClick={() => set(undefined)}>다른 파일 고르기</button></div></Form>}
  </Dialog>;
}

export function Trash() {
  const { data, error, load } = useGet<{ works: { id: string; title: string; deletedAt: number }[]; episodes: { id: string; title: string; workId: string; work: string; deletedAt: number }[] }>("/trash");
  const left = (t: number) => `${Math.max(0, 30 - Math.floor((Date.now() - t) / 864e5))}일 뒤 영구 삭제`;
  const row = (key: string, name: string, at: number, url: string) => <li className="w" key={key}><b>{name}</b><span>{when(at)}</span><span>{left(at)}</span><span className="row"><Act run={async () => { await post(`${url}/restore`); await load(); toast("되돌렸습니다."); }}><Undo2Icon />되돌리기</Act><Act className="btn bad" run={async () => { if (!confirm(`‘${name}’을 영구 삭제할까요? 수정 이력까지 지워지며 되돌릴 수 없습니다.`)) return; await del(`${url}/forever`); await load(); }}><Trash2Icon />영구 삭제</Act></span></li>;
  return <main className="home"><Top title="휴지통"><a className="btn" href="/"><ChevronLeftIcon />내 작품으로</a></Top><div className="wrap">{!data ? <Loading error={error} retry={load} /> : <>
    <section className="works"><h2><BookOpenIcon />작품</h2>{data.works.length ? <ul>{data.works.map((w) => row(w.id, w.title, w.deletedAt, `/works/${w.id}`))}</ul> : <p className="muted">비어 있습니다.</p>}</section>
    <section className="works"><h2>회차</h2>{data.episodes.length ? <ul>{data.episodes.map((e) => row(e.id, `${e.work} / ${e.title}`, e.deletedAt, `/works/${e.workId}/episodes/${e.id}`))}</ul> : <p className="muted">비어 있습니다.</p>}</section></>}</div></main>;
}
