import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileTypeFromBuffer } from "file-type";
import sharp from "sharp";
import { z } from "zod";
import { db, FILES_DIR, newId } from "../db.ts";
import { bad, nfc, notFound, type Work } from "../http.ts";
import { at, entries, KIND_NAME, type EntryAt } from "../bible.ts";
import { episode, order } from "../manuscript.ts";
import { matcher } from "../../shared/mentions.ts";
import type { Item } from "./context.ts";
import { ref, worst, worstImage, type ProviderName } from "./catalog.ts";
import { TASKS } from "./prompts.ts";
import { choose, type Prepared, type Run, type RunInput } from "./tasks.ts";
import { inputBound } from "./types.ts";

export type Asset = { id: string; work_id: string; run_id: string | null; parent_asset_id: string | null; storage_path: string; mime_type: string; byte_size: number; sha256: string; width: number | null; height: number | null; prompt: string | null; recipe_json: string; created_at: number };
type Base = { entryId: string; kind: EntryAt["kind"]; name: string; appearance: string; lookId: string | null; lookName: string; lookDetail: string; lookVersion: number | null; refs: string[] };
export type Recipe = { purpose?: string; scene?: string; fix?: string; episodeId?: string | null; style?: { id: string; version: number; name: string } | null; bases?: Base[]; ratio?: string; large?: boolean; model?: string; upload?: boolean };

export function asset(workId: string, id: string): Asset {
  const a = db().prepare("SELECT * FROM assets WHERE id=? AND work_id=?").get(id, workId) as Asset | undefined; if (!a) throw notFound(); return a;
}
export const fileOf = (a: Asset) => path.join(FILES_DIR, a.storage_path);
export function imageData(workId: string, id: string) {
  const a = asset(workId, id); if (!a.mime_type.startsWith("image/")) throw bad("그림 파일이 아닙니다.");
  return { data: fs.readFileSync(fileOf(a)).toString("base64"), mime: a.mime_type };
}
/** 내용으로 형식을 확인하고 다시 인코딩한다. SVG와 HTML, 사진에 든 위치 정보는 남지 않는다. */
export async function cleanImage(buf: Buffer) {
  const t = await fileTypeFromBuffer(buf); if (!t || !["image/png", "image/jpeg", "image/webp"].includes(t.mime)) throw bad("PNG, JPG, WEBP 그림만 쓸 수 있습니다.", "bad_image");
  try { const o = await sharp(buf, { limitInputPixels: 60_000_000 }).rotate().resize({ width: 4096, height: 4096, fit: "inside", withoutEnlargement: true }).png({ compressionLevel: 8 }).toBuffer({ resolveWithObject: true }); return { data: o.data, width: o.info.width, height: o.info.height, mime: "image/png", ext: "png" }; }
  catch { throw bad("그림 파일을 읽을 수 없습니다.", "bad_image"); }
}
/** 파일을 먼저 디스크에 확정한 뒤 DB에 적는다. DB 기록이 실패하면 주인 없는 파일은 하루 뒤 정리된다. */
export function storeFile(workId: string, f: { data: Buffer; mime: string; ext: string; width?: number; height?: number }) {
  const id = newId(), rel = path.join(workId, `${id}.${f.ext}`), full = path.join(FILES_DIR, rel); fs.mkdirSync(path.dirname(full), { recursive: true });
  const fd = fs.openSync(full, "wx", 0o600); try { fs.writeFileSync(fd, f.data); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  return (x: { run?: string; parent?: string | null; prompt?: string; recipe?: Recipe } = {}) => {
    db().prepare("INSERT INTO assets(id,work_id,run_id,parent_asset_id,storage_path,mime_type,byte_size,sha256,width,height,prompt,recipe_json,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)")
      .run(id, workId, x.run ?? null, x.parent ?? null, rel, f.mime, f.data.length, createHash("sha256").update(f.data).digest("hex"), f.width ?? null, f.height ?? null, x.prompt ?? null, JSON.stringify(x.recipe ?? {}), Date.now());
    return id;
  };
}

export type LinkKind = "work" | "episode" | "bible" | "note" | "look" | "style"; export type Role = "cover" | "reference" | "gallery" | "attachment";
export function link(workId: string, assetId: string, kind: LinkKind, target: string, role: Role) {
  asset(workId, assetId);
  const table = { work: "works", episode: "episodes", bible: "bible_entries", note: "notes", look: "entry_looks", style: "image_styles" }[kind];
  if (kind === "work" ? target !== workId : !db().prepare(`SELECT 1 FROM ${table} WHERE id=? AND work_id=?`).get(target, workId)) throw notFound();
  if (role === "cover") { if (kind !== "work") throw bad("표지는 작품에만 지정할 수 있습니다."); db().prepare("DELETE FROM asset_links WHERE work_id=? AND target_kind='work' AND role='cover'").run(workId); }
  db().prepare("INSERT INTO asset_links(work_id,asset_id,target_kind,target_id,role) VALUES(?,?,?,?,?) ON CONFLICT DO UPDATE SET role=excluded.role").run(workId, assetId, kind, target, role);
  if (kind === "style") db().prepare("UPDATE image_styles SET version=version+1 WHERE id=?").run(target);
}
const refsOf = (workId: string, kind: LinkKind, id: string) => db().prepare("SELECT asset_id FROM asset_links WHERE work_id=? AND target_kind=? AND target_id=? AND role='reference' ORDER BY asset_id").pluck().all(workId, kind, id) as string[];

export type Style = { id: string; name: string; guide: string; avoid: string; provider: string; model: string; is_default: number; version: number };
export const styles = (workId: string) => (db().prepare("SELECT * FROM image_styles WHERE work_id=? ORDER BY is_default DESC, id").all(workId) as Style[]).map(({ is_default, ...s }) => ({ ...s, isDefault: !!is_default, refs: refsOf(workId, "style", s.id) }));

const RATIOS = ["1:1", "2:3", "3:2", "9:16", "16:9"] as const, txt = (n: number) => z.string().max(n).transform(nfc);
export const imageSchema = z.object({
  purpose: z.enum(["cover", "illustration", "entry", "note", "map"]), scene: txt(4000).default(""), episodeId: z.string().nullable().default(null),
  /** 이름으로 찾은 대상에 더하거나 뺄 설정 */
  add: z.array(z.string()).max(20).default([]), skip: z.array(z.string()).max(50).default([]), looks: z.record(z.string(), z.string()).default({}),
  styleId: z.string().nullable().optional(), ratio: z.enum(RATIOS).default("2:3"), large: z.boolean().default(false),
  parentId: z.string().nullable().default(null), fix: txt(2000).default(""), target: z.object({ kind: z.enum(["work", "episode", "bible", "note", "look", "style"]), id: z.string() }).nullable().default(null), model: z.string().max(200).optional(),
});
export type ImageRequest = z.output<typeof imageSchema>;
const WHAT = { cover: "웹소설 표지 그림. 제목이 놓일 위쪽을 비워 둔다.", illustration: "소설 삽화", entry: "설정 자료 그림. 단순한 배경에서 대상의 외형이 분명히 보이게 한다.", note: "소설 자료 그림", map: "지도풍 자료 그림" };
const MAX_REFS: Partial<Record<ProviderName, number>> = { google: 14, openai: 10, openrouter: 10 };

/** 요청마다 화풍, 외형, 회차별 모습, 장면을 서버가 같은 순서로 조립한다. 외형은 작가가 쓴 글을 그대로 넣는다. */
export function compose(work: Work, r: ImageRequest) {
  const parent = r.parentId ? asset(work.id, r.parentId) : undefined, from = parent ? (JSON.parse(parent.recipe_json) as Recipe) : {};
  if (parent && !r.fix.trim() && !r.scene.trim()) throw bad("무엇을 바꿀지 적어 주세요.");
  const ep = r.episodeId ? episode(work.id, r.episodeId) : undefined, ord = order(work.id), all = entries(work.id);
  const scene = r.scene.trim() || (parent ? from.scene ?? "" : r.purpose === "cover" ? work.synopsis : ep ? (JSON.parse(ep.outline_json) as string[])[0] ?? ep.content_text.slice(0, 500) : "");
  const found = [...new Set([...r.add, ...matcher(all)(`${scene}\n${r.fix}`).map((m) => m.id), ...(parent ? (from.bases ?? []).map((b) => b.entryId) : [])])].filter((id) => !r.skip.includes(id));
  const bases = found.flatMap((id): Base[] => {
    const e = all.find((x) => x.id === id); if (!e) { if (r.add.includes(id)) throw notFound(); return []; }
    if (e.kind === "event" || e.kind === "rule" || e.kind === "term") return [];
    const v = ep ? at(ord, ep.id, e) : undefined, l = r.looks[id] ? e.looks.find((x) => x.id === r.looks[id]) : r.looks[id] === "" ? undefined : v?.look ?? (e.looks.length === 1 && !ep ? e.looks[0] : undefined);
    const refs = [...(l ? refsOf(work.id, "look", l.id) : []), ...refsOf(work.id, "bible", e.id)];
    return [{ entryId: e.id, kind: e.kind, name: e.name, appearance: e.appearance, lookId: l?.id ?? null, lookName: l?.name ?? "", lookDetail: l?.detail ?? "", lookVersion: l?.version ?? null, refs }];
  });
  const list = styles(work.id), style = r.styleId === null ? undefined : r.styleId ? list.find((s) => s.id === r.styleId) : list.find((s) => s.isDefault); if (r.styleId && !style) throw notFound();
  // 작품의 이미지 모델은 화풍에 고정한다. 모델이 바뀌면 같은 기준을 넣어도 그림이 달라진다.
  const model = choose("image", work, r.model ?? style?.model), max = MAX_REFS[model.provider] ?? 0;
  // 대상마다 한 장씩 먼저 넣고, 남는 자리에 두 번째 장을 넣는다.
  const wanted: { id: string; purpose: "edit_source" | "character" | "place" | "item" | "style"; label: string; base?: Base }[] = parent ? [{ id: parent.id, purpose: "edit_source", label: "고칠 그림" }] : [];
  for (let i = 0; i < 4; i++) for (const b of bases) if (b.refs[i]) wanted.push({ id: b.refs[i], purpose: b.kind === "character" ? "character" : b.kind === "place" ? "place" : "item", label: `${b.name}${b.lookName ? ` ${b.lookName}` : ""}`, base: b });
  for (const s of style?.refs.slice(0, 2) ?? []) wanted.push({ id: s, purpose: "style", label: `화풍 견본 ${style!.name}` });
  const uniq = wanted.filter((w, i) => wanted.findIndex((x) => x.id === w.id) === i), refs = uniq.slice(0, max), omitted = uniq.slice(max).map((w) => w.label);
  const nos = (b: Base) => refs.flatMap((x, i) => (x.base === b ? [`${i + 1}번`] : []));
  const lines = parent && r.fix.trim() ? [`1번 이미지를 고친다. 다음만 바꾸고 나머지 구도, 인물, 색은 그대로 둔다.`, `바꿀 것: ${r.fix.trim()}`] : [parent ? "1번 이미지를 바탕으로 변형한 그림을 새로 그린다." : "", `그릴 것: ${WHAT[r.purpose]}`, scene ? `장면: ${scene}` : ""];
  if (bases.length) lines.push("", "외형 기준. 아래 특징을 바꾸지 않는다.", ...bases.map((b) => [`- ${KIND_NAME[b.kind]} ${b.name}${b.appearance ? `: ${b.appearance}` : ""}`, b.lookName ? `  지금 모습: ${b.lookName}${b.lookDetail ? `. ${b.lookDetail}` : ""}` : "", nos(b).length ? `  기준 이미지: ${nos(b).join(", ")}` : ""].filter(Boolean).join("\n")));
  if (style) { lines.push("", `화풍: ${style.guide}`); if (style.avoid) lines.push(`피할 것: ${style.avoid}`); const n = refs.flatMap((x, i) => (x.purpose === "style" ? [`${i + 1}번`] : [])); if (n.length) lines.push(`${n.join(", ")} 이미지는 색과 선, 빛만 참고하고 그 안의 인물과 물건은 옮기지 않는다.`); lines.push("장면과 시간대, 인물이 달라져도 이 화풍의 선, 색, 명암, 질감을 그대로 지킨다."); }
  lines.push("", "그림 안에 글자, 서명, 워터마크를 넣지 않는다.");
  const warnings = [...(omitted.length ? [`모델이 받는 그림 수(${max}장)를 넘어 다음 기준이 빠집니다: ${omitted.join(", ")}`] : []), ...bases.filter((b) => !b.appearance && !b.refs.length).map((b) => `${b.name}에는 외형 기준이 없습니다. 그릴 때마다 모습이 달라질 수 있습니다.`), ...(style ? [] : ["작품 화풍을 정하지 않았습니다. 그림마다 분위기가 달라질 수 있습니다."])];
  const prompt = lines.filter((l, i) => l || (i && lines[i - 1])).join("\n").trim();
  const recipe: Recipe = { purpose: r.purpose, scene, ...(r.fix ? { fix: r.fix } : {}), episodeId: ep?.id ?? null, style: style ? { id: style.id, version: style.version, name: style.name } : null, bases, ratio: r.ratio, large: r.large, model: ref(model) };
  return { model, prompt, scene, bases, style: style ?? null, refs: refs.map(({ base: _, ...x }) => x), omitted, warnings, recipe, reserve: worstImage(model, Buffer.byteLength(prompt), refs.length, r.large), episodeId: ep?.id ?? null };
}
export function prepareImage(work: Work, r: ImageRequest): Prepared {
  const c = compose(work, r); if (!c.scene.trim() && !r.fix.trim() && !c.bases.length) throw bad("무엇을 그릴지 적어 주세요.");
  if (r.target) { const t = r.target; if (t.kind === "work" ? t.id !== work.id : !db().prepare(`SELECT 1 FROM ${{ episode: "episodes", bible: "bible_entries", note: "notes", look: "entry_looks", style: "image_styles" }[t.kind]} WHERE id=? AND work_id=?`).get(t.id, work.id)) throw notFound(); }
  const items: Item[] = [...c.bases.map((b): Item => ({ kind: "bible", id: b.entryId, label: `${b.name}${b.lookName ? ` (${b.lookName})` : ""} 기준 이미지 ${b.refs.length}장`, included: true })), ...(c.style ? [{ kind: "work" as const, label: `화풍 ${c.style.name}`, included: true, version: c.style.version }] : []), ...c.omitted.map((l): Item => ({ kind: "bible", label: l, included: false, reason: "모델이 받는 그림 수 초과" }))];
  const input = { effort: "medium", system: "", parts: [], maxOutput: 0, maxSteps: 1, image: { prompt: c.prompt, refs: c.refs.map((x) => x.id), ratio: r.ratio, large: r.large }, meta: { recipe: c.recipe, parent: r.parentId, inputs: c.refs, target: r.target } } as RunInput;
  return { task: "image", model: c.model, input, items, reserve: c.reserve, episodeId: c.episodeId };
}
export async function finishImage(run: Run, input: RunInput, data: Buffer) {
  const f = await cleanImage(data), save = storeFile(run.work_id!, f), m = input.meta as { recipe: Recipe; parent: string | null; inputs: { id: string; purpose: string }[]; target: { kind: LinkKind; id: string } | null }, prompt = (input as RunInput & { image: { prompt: string } }).image.prompt;
  return () => {
    const live = (id: string) => !!db().prepare("SELECT 1 FROM assets WHERE id=?").get(id), id = save({ run: run.id, parent: m.parent && live(m.parent) ? m.parent : null, prompt, recipe: m.recipe });
    for (const i of m.inputs) if (live(i.id)) db().prepare("INSERT OR IGNORE INTO asset_inputs(work_id,asset_id,input_asset_id,purpose) VALUES(?,?,?,?)").run(run.work_id, id, i.id, i.purpose);
    if (m.target) try { link(run.work_id!, id, m.target.kind, m.target.id, "gallery"); } catch { /* 만드는 사이 대상이 지워졌으면 보관함에만 둔다 */ }
    return { assetId: id };
  };
}
/** 만들 때 쓴 기준이 지금과 다르면 무엇이 달라졌는지 돌려준다. */
export function outdated(workId: string, a: Asset, now = { entries: new Map(entries(workId).map((e) => [e.id, e])), styles: new Map(styles(workId).map((s) => [s.id, s])) }): string[] {
  const r = JSON.parse(a.recipe_json) as Recipe, why: string[] = [], s = r.style && now.styles.get(r.style.id);
  if (r.style && s && s.version !== r.style.version) why.push(`화풍 ${r.style.name}`);
  for (const b of r.bases ?? []) { const e = now.entries.get(b.entryId), l = b.lookId && e?.looks.find((x) => x.id === b.lookId); if (!e) continue;
    const refs = [...(l ? refsOf(workId, "look", l.id) : []), ...refsOf(workId, "bible", e.id)];
    // 이 그림을 나중에 기준으로 지정한 것은 기준이 바뀐 것으로 보지 않는다.
    if (e.appearance !== b.appearance || (l && l.version !== b.lookVersion) || refs.filter((x) => x !== a.id).join() !== b.refs.join()) why.push(`${b.name}의 외형 기준`); }
  return why;
}
export function prepareCompare(work: Work, id: string, want?: string): Prepared {
  const a = asset(work.id, id), r = JSON.parse(a.recipe_json) as Recipe, all = new Map(entries(work.id).map((e) => [e.id, e])), refs = [a.id];
  const text = (r.bases ?? []).flatMap((b) => { const e = all.get(b.entryId); if (!e) return []; const l = e.looks.find((x) => x.id === b.lookId), body = [e.appearance, l ? [l.name, l.detail].filter(Boolean).join(": ") : ""].filter(Boolean).join("\n"); const img = [...(l ? refsOf(work.id, "look", l.id) : []), ...refsOf(work.id, "bible", e.id)].filter((x) => x !== a.id && !refs.includes(x)).slice(0, 2); if (!body && !img.length) return []; const n = img.map((x) => refs.push(x)); return [`${e.name}${n.length ? ` (기준 이미지 ${n.join(", ")}번)` : ""} [${e.id}]\n${body}`]; }).join("\n\n");
  if (!text) throw bad("비교할 외형 기준이 없습니다. 설정집에 외형을 적거나 기준 이미지를 지정하세요.");
  const spec = TASKS.image_compare, model = choose("compare", work, want), parts = [...refs.map((x) => ({ asset: x })), { text: `<외형 기준>\n${text}\n</외형 기준>\n\n<요청>\n1번 이미지를 항목별로 비교한다.\n</요청>` }];
  const input: RunInput = { effort: spec.effort, system: spec.system, parts, maxOutput: 6000, maxSteps: 1, meta: { assetId: a.id } };
  return { task: "image_compare", model, input, items: [{ kind: "text", label: `그림과 기준 이미지 ${refs.length - 1}장`, included: true }], episodeId: null, reserve: worst(model, inputBound({ system: spec.system, history: [], parts: parts.map((p) => ("asset" in p ? { data: "", mime: "" } : p)), schema: spec.schema }), 6000) };
}
