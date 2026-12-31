import { z } from "zod";
import { db } from "../db.ts";
import { KIND_NAME, entries, entry, entrySchema, KINDS } from "../bible.ts";
import { episode, order } from "../manuscript.ts";
import { search } from "../search.ts";
import { name, relations } from "./context.ts";
import { textChange, type Draft } from "./proposals.ts";
import type { Item } from "./context.ts";

const PAGE = 12_000;
const inputs = {
  search_work: z.object({ query: z.string().min(1).max(200) }),
  read_episode: z.object({ episode_id: z.string(), mode: z.enum(["summary", "full"]), offset: z.number().int().min(0).default(0) }),
  read_bible: z.object({ entry_id: z.string() }),
  propose_change: z.object({ kind: z.enum(["manuscript", "new_entry", "fact", "plot"]), target_id: z.string().nullable().default(null), original: z.string().nullable().default(null), title: z.string().nullable().default(null), entry_kind: z.enum(KINDS).nullable().default(null), text: z.string().min(1).max(50_000) }),
};
/** 작품 ID는 AI가 아니라 서버가 정한다. 읽기와 제안만 있고 저장하는 도구는 없다. */
export function workTools(workId: string) {
  const refs: Item[] = [], drafts: Draft[] = [];
  const ref = (i: Item) => { if (!refs.some((r) => r.kind === i.kind && r.id === i.id)) refs.push(i); };
  const run = (tool: string, raw: unknown): string => {
    if (!Object.hasOwn(inputs, tool)) return "없는 도구입니다.";
    const v = inputs[tool as keyof typeof inputs].safeParse(raw); if (!v.success) return `입력이 올바르지 않습니다: ${v.error.issues[0].path.join(".")} ${v.error.issues[0].message}`;
    const ord = order(workId);
    if (tool === "search_work") { const hits = search(workId, (v.data as { query: string }).query, 15); return hits.length ? JSON.stringify(hits) : "찾은 것이 없습니다."; }
    if (tool === "read_episode") {
      const d = v.data as z.output<typeof inputs.read_episode>, e = episode(workId, d.episode_id), p = ord.get(e.id)!;
      ref({ kind: "episode", id: e.id, label: `${name(p)}${d.mode === "summary" ? " 요약" : ""}`, included: true, version: e.version });
      if (d.mode === "summary") return e.summary ? `${name(p)} 요약: ${e.summary}` : `${name(p)}에는 요약이 없습니다. full로 읽으세요.`;
      return `${name(p)}, 전체 ${e.content_text.length}자 중 ${d.offset}부터:\n${e.content_text.slice(d.offset, d.offset + PAGE)}`;
    }
    if (tool === "read_bible") {
      const e = entry(workId, (v.data as { entry_id: string }).entry_id), at = (id: string | null, f: string) => (id ? name(ord.get(id)!) : f);
      ref({ kind: "bible", id: e.id, label: e.name, included: true, version: e.version });
      return JSON.stringify({ id: e.id, 종류: KIND_NAME[e.kind], 이름: e.name, 별칭: e.aliases, 설명: e.description, 외형: e.appearance, 작중시점: e.storyDate, 관계: relations(entries(workId), e), 사실: e.facts.map((f) => ({ 내용: f.body, 범위: `${at(f.from, "처음")}부터 ${at(f.until, "끝")}까지`, 비밀: f.secret })) });
    }
    const d = v.data as z.output<typeof inputs.propose_change>;
    if (drafts.length >= 5) return "한 답변에서 제안은 5개까지입니다.";
    if (d.kind === "new_entry") {
      if (!d.title || !d.entry_kind) return "title과 entry_kind를 채우세요.";
      drafts.push({ kind: "bible", value: { entry: entrySchema.parse({ kind: d.entry_kind, name: d.title, description: d.text }), quote: "" } }); return "제안을 만들었습니다. 작가가 수락해야 저장됩니다.";
    }
    if (!d.target_id) return "target_id를 채우세요.";
    if (d.kind === "fact") { const e = entry(workId, d.target_id); drafts.push({ kind: "bible", target: e.id, base: e.version, value: { fact: { body: d.text, from: null, secret: false }, quote: "" } }); return "제안을 만들었습니다."; }
    const e = episode(workId, d.target_id);
    if (d.kind === "plot") { drafts.push({ kind: "plot", target: e.id, base: e.version, original: e.outline_json, value: { outline: d.text.split("\n").map((l) => l.trim()).filter(Boolean) } }); return "제안을 만들었습니다."; }
    if (!d.original) return "바꿀 원문(original)을 채우세요.";
    const i = e.content_text.indexOf(d.original);
    if (i < 0) return "원문을 찾지 못했습니다. read_episode로 다시 읽고 한 글자도 바꾸지 말고 옮기세요.";
    if (e.content_text.indexOf(d.original, i + 1) >= 0) return "같은 문장이 여러 곳에 있습니다. 앞뒤를 더 길게 옮기세요.";
    drafts.push(textChange(e.id, e.version, e.content_text, i, i + d.original.length, d.text)); return "제안을 만들었습니다.";
  };
  const exec = (tool: string, raw: unknown, last: boolean) => {
    let out: string; try { out = db().transaction(() => run(tool, raw))().slice(0, 14_000); } catch { out = "그 작품 안에서 찾을 수 없습니다."; }
    return last ? `${out}\n\n(도구를 더 쓸 수 없습니다. 지금까지 본 내용으로 답하세요.)` : out;
  };
  return { exec, refs, drafts };
}
