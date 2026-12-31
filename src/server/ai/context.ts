import { db } from "../db.ts";
import { at, entries, foreshadows, KIND_NAME, type Entry, type EntryAt } from "../bible.ts";
import { episode, order, type Place } from "../manuscript.ts";
import { profile } from "../routes/works.ts";
import { matcher } from "../../shared/mentions.ts";
import type { Work } from "../http.ts";

/** 화면에 보여 주는 참고 목록. 넣지 못한 것도 이유와 함께 남긴다. */
export type Item = { kind: "rule" | "work" | "bible" | "summary" | "episode" | "foreshadow" | "plot" | "note" | "text"; id?: string; label: string; included: boolean; reason?: string; version?: number };
export type Built = { stable: string; variable: string; items: Item[]; entries: EntryAt[] };
type Opt = { episodeId?: string; before?: string; look?: string; budget?: number; raw?: boolean };

export const name = (p: Place) => `${p.no}화 「${p.title}」`;
const tag = (t: string, body: string, attr = "") => (body.trim() ? `<${t}${attr}>\n${body.trim()}\n</${t}>` : "");
const join = (...x: string[]) => x.filter(Boolean).join("\n\n");

export function describe(e: EntryAt, rel: string[] = []): string {
  return [`- ${KIND_NAME[e.kind]} ${e.name}${e.aliases.length ? ` (${e.aliases.join(", ")})` : ""} [${e.id}]${e.hidden ? " (독자에게 아직 드러내지 말 것)" : ""}`,
    e.storyDate ? `  작중 시점: ${e.storyDate}` : "", e.description ? `  설명: ${e.description}` : "", e.appearance ? `  외형: ${e.appearance}` : "",
    e.look ? `  지금 모습: ${e.look.name}${e.look.detail ? ` - ${e.look.detail}` : ""}` : "",
    ...e.facts.map((f) => `  사실${f.secret ? "(독자에게 아직 드러내지 말 것)" : ""}: ${f.body}`), ...rel.map((r) => `  관계: ${r}`)].filter(Boolean).join("\n");
}
export function relations(all: Entry[], e: { id: string }): string[] {
  const nameOf = new Map(all.map((x) => [x.id, x.name]));
  return [...(all.find((x) => x.id === e.id)?.relations ?? []).map((r) => `${nameOf.get(r.to)}에게 ${r.label}`),
    ...all.flatMap((x) => x.relations.filter((r) => r.to === e.id).map((r) => `${x.name}에게서 ${r.label}`))];
}
/** 작품 정보와 문체. 거의 바뀌지 않아 앞에 둔다. */
export function workInfo(work: Work): string {
  const p = profile(work);
  return tag("작품", [`제목: ${work.title}`, p.genre && `장르: ${p.genre}`, p.pov && `시점: ${p.pov}`, p.style && `문체 지침:\n${p.style}`, p.banned.length && `쓰지 말 표현: ${p.banned.join(", ")}`,
    work.synopsis && `전체 줄거리(작가의 계획이다. 아직 쓰지 않은 부분을 미리 드러내지 말 것):\n${work.synopsis}`].filter(Boolean).join("\n"));
}

/**
 * 현재 회차 시점의 맥락을 만든다. 앞쪽(stable)은 요청마다 같고 뒤쪽(variable)은 바뀐다.
 * 예산을 넘으면 관련도가 낮은 설정, 오래된 요약 순서로 뺀다.
 */
export function build(work: Work, o: Opt): Built {
  const items: Item[] = [{ kind: "rule", label: "공통 집필 규칙", included: true }, { kind: "work", label: "작품 정보와 문체 지침", included: true }];
  const ord = order(work.id), now = o.episodeId ? ord.get(o.episodeId)! : undefined, all = entries(work.id);
  const ep = o.episodeId ? episode(work.id, o.episodeId) : undefined, outline = ep ? (JSON.parse(ep.outline_json) as string[]) : [];
  const vol = ep ? (db().prepare("SELECT title,outline FROM volumes WHERE id=?").get(ep.volume_id) as { title: string; outline: string }) : undefined;
  const view = (e: Entry) => (now ? at(ord, now.id, e) : { ...at(ord, [...ord.keys()].at(-1)!, e), hidden: false });
  let left = o.budget ?? 90_000; const take = (s: string) => { if (s.length > left) return false; left -= s.length; return true; };

  const info = workInfo(work), pinned = all.filter((e) => e.pinned || e.kind === "rule").filter((e) => e.pinned).map(view);
  const pins = pinned.map((e) => describe(e, relations(all, e))).join("\n"); take(info + pins);
  for (const e of pinned) items.push({ kind: "bible", id: e.id, label: e.name, included: true, reason: "고정한 설정", version: e.version });

  const plot = ep ? join(vol?.outline ? tag("이번 권 줄거리", vol.outline) : "", outline.length ? tag("이번 회차 장면 계획", outline.map((s, i) => `${i + 1}. ${s}`).join("\n")) : "") : "";
  if (plot) { items.push({ kind: "plot", id: ep!.id, label: "권 줄거리와 이번 회차 장면", included: true }); take(plot); }
  const before = o.before ?? ""; if (before) { items.push({ kind: "text", id: ep?.id, label: `${name(now!)} 본문 ${before.length.toLocaleString()}자`, included: true, version: ep?.version }); take(before); }

  // 이름이 여러 곳에, 자주 나온 설정부터 넣는다. 지시와 장면 계획에 나온 이름을 더 무겁게 본다.
  const find = matcher(all), score = new Map<string, number>(), add = (t: string, w: number) => { for (const m of find(t)) score.set(m.id, (score.get(m.id) ?? 0) + w); };
  add(o.look ?? "", 20); add(outline.join("\n"), 10); add(before.slice(-4000), 3); add(before, 1);
  const off = new Set(ep ? (db().prepare("SELECT entry_id FROM mention_exclusions WHERE episode_id=?").pluck().all(ep.id) as string[]) : []);
  const near = all.filter((e) => score.has(e.id) && !e.pinned && !off.has(e.id)).sort((a, b) => score.get(b.id)! - score.get(a.id)!), related: EntryAt[] = [];
  for (const e of near) { const v = view(e), ok = take(describe(v, relations(all, v))); if (ok) related.push(v); items.push({ kind: "bible", id: e.id, label: e.name, included: ok, version: e.version, ...(ok ? {} : { reason: "분량 초과" }) }); }

  const fs = foreshadows(work.id).filter((f) => f.status !== "dropped" && now && (f.status === "planned" ? !f.due || ord.get(f.due)!.ord >= now.ord : f.planted ? ord.get(f.planted)!.ord <= now.ord : true) && !(f.resolved && ord.get(f.resolved)!.ord < now.ord));
  const seeds = fs.map((f) => `- ${f.title}: ${f.detail} (${f.status === "planned" ? "아직 심지 않음" : `${f.planted ? name(ord.get(f.planted)!) : ""}에 심음`}${f.due ? `, ${name(ord.get(f.due)!)}까지 회수 예정` : ""}. 독자에게 답을 미리 알리지 말 것)`).join("\n");
  if (seeds && take(seeds)) for (const f of fs) items.push({ kind: "foreshadow", id: f.id, label: f.title, included: true });

  // 앞 회차. 가까운 것부터 담고, 보여 줄 때는 이야기 순서로 놓는다.
  const past = now ? [...ord.values()].filter((p) => p.ord < now.ord && !p.deleted).reverse() : [], sums: { p: Place; t: string; i: Item }[] = []; let raws = 0;
  for (const p of past) {
    const e = episode(work.id, p.id); let i: Item, t = "";
    if (e.summary) { t = `${name(p)} 요약${e.summary_version !== null && e.summary_version < e.version ? "(본문을 고친 뒤 다시 정리하지 않음)" : ""}: ${e.summary}`; i = { kind: "summary", id: p.id, label: `${name(p)} 요약`, included: true, version: e.version }; }
    else if (!e.content_text.trim()) continue;
    else if (raws < 3) { raws++; t = `${name(p)} 원문:\n${e.content_text}`; i = { kind: "episode", id: p.id, label: `${name(p)} 원문`, included: true, reason: "요약 없음", version: e.version }; }
    else i = { kind: "episode", id: p.id, label: name(p), included: false, reason: "요약 없음" };
    if (t && !take(t)) { t = ""; i = { ...i, included: false, reason: "분량 초과" }; }
    items.push(i); if (t) sums.push({ p, t, i });
  }
  const prev = past[0] ? episode(work.id, past[0].id) : undefined, tail = prev?.summary ? prev.content_text.slice(-1500) : "";
  return {
    stable: join(info, tag("세계 규칙과 고정한 설정", pins), tag("앞선 회차", sums.reverse().map((s) => s.t).join("\n\n"))),
    variable: join(tag("관련 설정", related.map((e) => describe(e, relations(all, e))).join("\n"), now ? ` 시점="${now.no}화"` : ""), tag("복선", seeds), tail && take(tail) ? tag("바로 앞 회차의 끝부분", tail) : "", plot, now ? `지금 쓰는 회차: ${name(now)}` : "", before ? tag("지금까지 쓴 본문", before) : ""),
    items, entries: [...pinned, ...related],
  };
}
