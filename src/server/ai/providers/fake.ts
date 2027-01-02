import sharp from "sharp";
import { bytes, inputBound, ProviderError, type Call, type Hooks, type ImageCall, type ImageReply, type Provider, type Reply } from "../types.ts";

// 시험용 제공사. AI_FAKE=1일 때만 쓰인다. 받은 내용만 보고 늘 같은 답을 만든다.
const wait = (ms: number, s: AbortSignal) => new Promise<void>((ok, no) => { if (s.aborted) return no(s.reason); const t = setTimeout(ok, ms); s.addEventListener("abort", () => { clearTimeout(t); no(s.reason); }, { once: true }); });
export type Script = (c: Call) => { text?: string; json?: unknown; tools?: [string, object][]; stop?: Reply["stop"]; segments?: Reply["segments"] } | undefined;
export const fakeScript: { run?: Script; calls: Call[]; images: ImageCall[] } = { calls: [], images: [] };

function answer(c: Call): ReturnType<Script> {
  const all = c.parts.map((p) => ("text" in p ? p.text : "")).join("\n"), req = all.match(/<요청>\n([\s\S]*?)\n<\/요청>/)?.[1] ?? "", tagged = (t: string) => all.match(new RegExp(`<${t}[^>]*>\n([\\s\\S]*?)\n</${t}>`))?.[1] ?? "";
  const line = (t: string) => t.split("\n").map((l) => l.trim()).find((l) => l.length > 5) ?? "", ids = [...all.matchAll(/^- (?:인물|장소|세력|사물|용어|사건|세계 규칙) (.+?)(?: \(.*?\))? \[([\w-]{36})\]/gm)].map((m) => ({ name: m[1], id: m[2] }));
  if (c.task === "draft") return { text: "자정의 종이 열두 번 울렸다.\n린은 젖은 장갑을 벗고 서고의 문을 밀었다.\n***\n“늦었군.” 어둠 속에서 누군가 말했다." };
  if (c.task === "continue") return { text: "촛불이 한 번 흔들렸다.\n린은 숨을 죽이고 발소리가 멀어지기를 기다렸다." };
  if (c.task === "revise") return { text: `${tagged("고칠 부분").replace(/[.]$/, "")}, 그리고 숨을 골랐다.` };
  if (c.task === "ideas") return { json: { ideas: ["황제가 먼저 찾아온다", "서고가 불탄다", "스승의 편지가 온다"].map((title, i) => ({ title, body: `${title}. 갈등의 방향이 ${i + 1}번째로 달라진다.`, risk: "" })) } };
  if (c.task === "entry") return { json: { name: "베르트", aliases: ["늙은 문지기"], description: `${req.split("\n")[1] ?? "새 설정"}에 맞춘 설명`, appearance: "굽은 등, 회색 수염", story_date: "" } };
  if (c.task === "start") return { json: { premises: ["지우는 사람", "남기는 사람", "읽는 사람"].map((title) => ({ title, synopsis: `${req.split("\n").at(-1)} ${title}의 이야기.` })), characters: [{ name: "린", description: "마지막 필경사" }, { name: "칼리안", description: "이름을 잃은 황제" }, { name: "모르웬", description: "서고지기" }], conflicts: [{ title: "이름의 값", detail: "이름을 되찾으면 기억을 잃는다" }, { title: "두 주인", detail: "황제와 스승 사이" }, { title: "마지막 책", detail: "누구의 이름인가" }] } };
  if (c.task === "synopsis") return { text: `요약하면 ${line(tagged("요약할 회차"))}` };
  if (c.task === "summarize") { const t = tagged("정리할 회차"), q = line(t); return { json: { summary: `이 회차에서는 ${q}`, entries: [{ kind: "item", name: "젖은 장갑", aliases: [], description: "린이 벗어 둔 장갑", quote: q }, { kind: "place", name: "없는 곳", aliases: [], description: "근거 없음", quote: "원고에 없는 문장입니다" }], facts: ids[0] ? [{ entry_id: ids[0].id, body: "이 회차에서 새로 밝혀진 사실", quote: q }] : [], foreshadows: [{ foreshadow_id: null, title: "열두 번의 종", detail: "왜 열두 번인가", quote: q }] } }; }
  if (c.task === "check") { const t = tagged("점검할 회차"), hit = ids.map((e) => ({ e, q: t.split("\n").find((l) => l.includes(e.name)) })).find((x) => x.q); return { json: { findings: [...(hit ? [{ quote: hit.q, entry_id: hit.e.id, source_episode_id: null, evidence: `${hit.e.name}의 설정`, reason: "설정과 원고가 함께 참일 수 없다." }] : []), { quote: "원고에 없는 문장입니다", entry_id: null, source_episode_id: null, evidence: "", reason: "버려져야 한다" }] } }; }
  if (c.task === "review") { const q = line(tagged("읽을 회차")); return { json: { aspects: [{ aspect: "몰입", level: "좋음", comment: "첫 문장이 분명하다.", quotes: [q] }, { aspect: "속도", level: "보통", comment: "가운데가 느리다.", quotes: [] }, { aspect: "회차 끝의 궁금증", level: "약함", comment: "끝에 질문이 없다.", quotes: ["원고에 없는 문장입니다"] }], first_fix: "마지막 문장에 새로운 위험을 넣는다." } }; }
  if (c.task === "style") return { text: "- 문장 길이: 짧게 끊는다.\n- 시점과 거리: 3인칭으로 가까이 붙는다.\n- 대사: 설명 없이 바로 던진다." };
  if (c.task === "ask_notes") { const m = all.match(/<자료 id="([\w-]+)"[^\n]*\n([\s\S]*?)\n<\/자료>/); return { json: { answers: [{ text: `자료에는 이렇게 적혀 있다: ${line(m?.[2] ?? "")}`, note_id: m?.[1] ?? "", quote: line(m?.[2] ?? "") }, { text: "지어낸 답", note_id: m?.[1] ?? "", quote: "자료에 없는 문장입니다" }], missing: "정확한 연도" } }; }
  if (c.task === "image_compare") return { json: { items: [...all.matchAll(/\[([\w-]{36})\]\n([\s\S]*?)(?=\n\n|\n<\/|$)/g)].flatMap((m) => m[2].split(/[,\n]/).map((x) => x.replace(/^- /, "").trim()).filter(Boolean).map((trait, i) => ({ entry_id: m[1], trait, result: ["same", "different", "not_visible"][i % 3], note: i % 3 === 1 ? "기준과 색이 다르다" : "" }))) } };
  if (c.task === "research") return { segments: [["## 확인된 사실\n- "], ["밤에는 성문을 닫고 통행을 막았다.", "https://example.org/history/curfew"], ["\n- 종은 모두 서른세 번 울렸다.\n## 엇갈리는 내용\n- "], ["시작 시각은 자료마다 다르다.", "https://example.org/history/bell"], ["\n## 찾지 못한 것\n- 필경사의 야간 통행증 기록은 찾지 못했다.\n## 소설에 쓸 만한 소재\n- 종소리를 세는 필경사."]].map(([text, url]) => ({ text, sources: url ? [{ url, title: "시험용 역사 자료", cited: "The gates were closed at night." }] : [] })) };
  if (c.task === "chat") { const id = c.system && all.match(/지금 보는 회차: .*? \[([\w-]{36})\]/)?.[1]; const sel = tagged("작가가 고른 문장"); return { tools: [["search_work", { query: "린" }], ...(id ? [["read_episode", { episode_id: id, mode: "full", offset: 0 }] as [string, object]] : []), ...(id && sel && req.includes("바꿔") ? [["propose_change", { kind: "manuscript", target_id: id, original: sel, title: null, entry_kind: null, text: `${sel.replace(/[.]$/, "")} 다시.` }] as [string, object]] : [])], text: `작품을 찾아보았습니다. “${req.slice(0, 30)}”에 대한 답입니다.` }; }
  return { text: "시험용 답입니다." };
}
export const fake: Provider = {
  async run(c: Call, h: Hooks): Promise<Reply> {
    fakeScript.calls.push(c); if (!h.allow(inputBound(c))) return { stop: "budget", text: "", segments: [], native: [] };
    const all = c.parts.map((p) => ("text" in p ? p.text : "")).join(""), a = fakeScript.run?.(c) ?? answer(c)!, slow = all.includes("[느리게]") ? 400 : 5;
    if (all.includes("[오류]")) { await wait(20, h.signal); throw Object.assign(new Error("overloaded"), { status: 529 }); }
    let input = bytes(c.system) + bytes(all); for (const [n, x] of a.tools ?? []) input += bytes(c.exec?.(n, x, false) ?? "");
    const full = a.json !== undefined ? JSON.stringify(a.json) : a.segments ? a.segments.map((s) => s.text).join("") : a.text ?? ""; let text = "";
    const stop = a.stop ?? (all.includes("[거절]") ? "refusal" : all.includes("[잘림]") ? "length" : "end"), chars = [...full], use = stop === "end" ? chars.length : Math.ceil(chars.length / 2), step = slow > 5 ? 2 : 12;
    for (let i = 0; i < use; i += step) { await wait(slow, h.signal); const t = chars.slice(i, Math.min(use, i + step)).join(""); text += t; h.onText(t); }
    h.usage({ input: Math.ceil(input / 3), cacheRead: 0, cacheWrite: 0, output: 200 + Math.ceil(bytes(text) / 3), searches: c.web ? 2 : 0 });
    return { stop, text, json: a.json, segments: a.segments ?? [{ text, sources: [] }], native: [{ role: "user", content: all }, { role: "assistant", content: text }] };
  },
  async image(c: ImageCall, h: Hooks): Promise<ImageReply> {
    fakeScript.images.push(c); if (!h.allow(bytes(c.prompt) + 500 + c.refs.length * 3000)) throw new ProviderError("budget"); await wait(c.prompt.includes("[느리게]") ? 3000 : 50, h.signal);
    if (c.prompt.includes("[거절]")) return { stop: "refusal" };
    h.usage({ input: bytes(c.prompt) + c.refs.length * 1100, cacheRead: 0, cacheWrite: 0, output: 300, imageOutput: c.large ? 1680 : 1120, searches: 0 });
    const [w, x] = c.ratio.split(":").map(Number), k = 768 / Math.max(w, x), hue = [...c.prompt].reduce((n, ch) => (n * 31 + ch.codePointAt(0)!) % 200, 7) + fakeScript.images.length % 50;
    return { stop: "end", data: await sharp({ create: { width: Math.round(w * k), height: Math.round(x * k), channels: 3, background: { r: 40 + hue / 2, g: 60 + hue / 3, b: 90 + hue / 4 } } }).png().toBuffer() };
  },
};
