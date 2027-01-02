import fs from "node:fs";
import sharp from "sharp";
import { z } from "zod";
import { db, newId } from "../db.ts";
import { bad, nfc, notFound, readBody, route, type Work } from "../http.ts";
import { asset, cleanImage, compose, fileOf, imageSchema, link, outdated, prepareCompare, prepareImage, storeFile, styles, type Asset, type LinkKind, type Recipe } from "../ai/images.ts";
import { ref } from "../ai/catalog.ts";
import { usable } from "../ai/connections.ts";
import { start, type Run } from "../ai/tasks.ts";
import { entries } from "../bible.ts";
import { order } from "../manuscript.ts";
import { name } from "../ai/context.ts";

const txt = (n: number) => z.string().max(n).transform(nfc);
// 화풍
const styleSchema = z.object({ name: txt(100).pipe(z.string().trim().min(1, "화풍 이름을 입력하세요.")), guide: txt(4000), avoid: txt(2000).default(""), model: z.string().max(200), isDefault: z.boolean().default(false) });
function writeStyle({ id: work, owner_id }: Work, b: z.output<typeof styleSchema>, id?: string) {
  const m = usable(owner_id).find((x) => ref(x) === b.model && x.kind === "image"); if (!m) throw bad("이미지 모델을 고르세요.");
  return db().transaction(() => {
    const old = id ? styles(work).find((s) => s.id === id) : undefined; if (id && !old) throw notFound();
    const first = !db().prepare("SELECT 1 FROM image_styles WHERE work_id=?").get(work), def = b.isDefault || first || !!old?.isDefault;
    if (def) db().prepare("UPDATE image_styles SET is_default=0 WHERE work_id=?").run(work);
    if (old) { const changed = old.guide !== b.guide || old.avoid !== b.avoid || old.model !== ref(m); db().prepare("UPDATE image_styles SET name=?,guide=?,avoid=?,provider=?,model=?,is_default=?,version=version+? WHERE id=?").run(b.name, b.guide, b.avoid, m.provider, ref(m), def ? 1 : 0, changed ? 1 : 0, old.id); return old.id; }
    const n = newId(); db().prepare("INSERT INTO image_styles(id,work_id,name,guide,avoid,provider,model,is_default) VALUES(?,?,?,?,?,?,?,?)").run(n, work, b.name, b.guide, b.avoid, m.provider, ref(m), def ? 1 : 0); return n;
  }).immediate();
}
route("GET", "/works/:work/styles", {}, ({ work }) => styles(work.id));
route("POST", "/works/:work/styles", { body: styleSchema }, ({ work, body }) => ({ id: writeStyle(work, body) }));
route("PUT", "/works/:work/styles/:id", { body: styleSchema }, ({ work, p, body }) => { writeStyle(work, body, p.id); });
route("DELETE", "/works/:work/styles/:id", {}, ({ work, p }) => { db().transaction(() => { if (!db().prepare("DELETE FROM image_styles WHERE id=? AND work_id=?").run(p.id, work.id).changes) throw notFound(); db().prepare("DELETE FROM asset_links WHERE work_id=? AND target_kind='style' AND target_id=?").run(work.id, p.id); }).immediate(); });

// 만들기: 확인(비용 없음) → 생성
route("POST", "/works/:work/images/preview", { body: imageSchema }, ({ work, body }) => { const { model: m, recipe: _, ...c } = compose(work, body); return { ...c, reserve: m.unpriced ? null : c.reserve, model: ref(m), modelName: m.name, provider: m.provider }; });
route("POST", "/works/:work/images", { body: imageSchema }, ({ user, work, body }) => ({ runId: start(user, work, prepareImage(work, body)) }));

type Link = { asset_id: string; kind: LinkKind; id: string; role: string };
function linksOf(work: { id: string; title: string }, only?: string) {
  const rows = db().prepare("SELECT asset_id, target_kind AS kind, target_id AS id, role FROM asset_links WHERE work_id=? AND (? IS NULL OR asset_id=?)").all(work.id, only ?? null, only ?? null) as Link[], ord = order(work.id);
  const get = (sql: string) => { const s = db().prepare(sql).pluck(); return (id: string) => s.get(id) as string | undefined; };
  const names: Record<LinkKind, (id: string) => string | undefined> = { work: () => work.title, episode: (id) => { const p = ord.get(id); return p && (p.deleted ? undefined : name(p)); }, bible: get("SELECT name FROM bible_entries WHERE id=?"), note: get("SELECT title FROM notes WHERE id=?"), look: get("SELECT b.name||' '||l.name FROM entry_looks l JOIN bible_entries b ON b.id=l.entry_id WHERE l.id=?"), style: get("SELECT name FROM image_styles WHERE id=?") };
  return Map.groupBy(rows.flatMap((r) => { const n = names[r.kind](r.id); return n ? [{ ...r, name: n }] : []; }), (r) => r.asset_id);
}
const list = (a: Asset) => { const r = JSON.parse(a.recipe_json) as Recipe; return { id: a.id, parentId: a.parent_asset_id, prompt: a.prompt, purpose: r.purpose ?? null, upload: !!r.upload, width: a.width, height: a.height, createdAt: a.created_at }; };
route("GET", "/works/:work/images", {}, ({ work, q }) => {
  const links = linksOf(work), now = { entries: new Map(entries(work.id).map((e) => [e.id, e])), styles: new Map(styles(work.id).map((s) => [s.id, s])) }, target = q.get("target");
  return (db().prepare("SELECT * FROM assets WHERE work_id=? AND mime_type LIKE 'image/%' ORDER BY id DESC").all(work.id) as Asset[]).map((a) => ({ ...list(a), links: (links.get(a.id) ?? []).map(({ asset_id: _, ...l }) => l), outdated: outdated(work.id, a, now) })).filter((a) => !target || a.links.some((l) => l.id === target));
});
route("GET", "/works/:work/images/:id", {}, ({ work, p }) => {
  const a = asset(work.id, p.id), run = a.run_id ? (db().prepare("SELECT model, provider, cost_micros FROM ai_runs WHERE id=?").get(a.run_id) as { model: string; provider: string; cost_micros: number }) : undefined;
  const cmp = db().prepare("SELECT * FROM ai_runs WHERE work_id=? AND task='image_compare' AND status='succeeded' AND json_extract(result_json,'$.assetId')=? ORDER BY id DESC LIMIT 1").get(work.id, a.id) as Run | undefined;
  return { ...list(a), recipe: JSON.parse(a.recipe_json), links: (linksOf(work, a.id).get(a.id) ?? []).map(({ asset_id: _, ...l }) => l), outdated: outdated(work.id, a), model: run?.model ?? null, cost: run?.cost_micros ?? null,
    inputs: db().prepare("SELECT input_asset_id AS id, purpose FROM asset_inputs WHERE asset_id=? ORDER BY purpose, input_asset_id").all(a.id), children: db().prepare("SELECT id FROM assets WHERE parent_asset_id=? ORDER BY id").pluck().all(a.id), compare: cmp ? { ...JSON.parse(cmp.result_json!), at: cmp.finished_at } : null };
});
route("POST", "/works/:work/images/:id/compare", { body: z.object({ model: z.string().max(200).optional() }) }, ({ user, work, p, body }) => ({ runId: start(user, work, prepareCompare(work, p.id, body.model)) }));
route("POST", "/works/:work/images/:id/compare/estimate", { body: z.object({ model: z.string().max(200).optional() }) }, ({ work, p, body }) => { const c = prepareCompare(work, p.id, body.model); return { reserve: c.model.unpriced ? null : c.reserve, modelName: c.model.name }; });

const UP = 20 * 1048576;
route("POST", "/works/:work/images/upload", { raw: UP }, async ({ req, work }) => { const f = await cleanImage(await readBody(req, UP)), save = storeFile(work.id, f); return { id: save({ recipe: { upload: true } }) }; });
const target = z.object({ kind: z.enum(["work", "episode", "bible", "note", "look", "style"]), id: z.string(), role: z.enum(["cover", "reference", "gallery", "attachment"]).default("gallery") });
route("POST", "/works/:work/images/:id/links", { body: target }, ({ work, p, body }) => { db().transaction(() => link(work.id, p.id, body.kind, body.id, body.role)).immediate(); });
route("POST", "/works/:work/images/:id/unlink", { body: target.omit({ role: true }) }, ({ work, p, body }) => { asset(work.id, p.id); const n = db().prepare("DELETE FROM asset_links WHERE work_id=? AND asset_id=? AND target_kind=? AND target_id=?").run(work.id, p.id, body.kind, body.id).changes; if (n && body.kind === "style") db().prepare("UPDATE image_styles SET version=version+1 WHERE id=?").run(body.id); });
route("DELETE", "/works/:work/images/:id", {}, ({ work, p }) => { const a = asset(work.id, p.id); if (!a.mime_type.startsWith("image/")) throw notFound(); db().prepare("DELETE FROM assets WHERE id=?").run(a.id); fs.rmSync(fileOf(a), { force: true }); });
/** 파일은 로그인한 작품 주인에게만, 내용으로 확인한 형식으로만 준다. */
route("GET", "/works/:work/files/:id", {}, async ({ work, p, q, req }) => {
  const a = asset(work.id, p.id), w = Number(q.get("w")) || 0, image = a.mime_type.startsWith("image/"), tag = `"${a.sha256.slice(0, 24)}-${w}"`, head: Record<string, string> = { "cache-control": "private, max-age=31536000, immutable", etag: tag, "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'; sandbox" };
  if (req.headers.get("if-none-match") === tag) return new Response(null, { status: 304, headers: head });
  let data: Buffer; try { data = fs.readFileSync(fileOf(a)); } catch { throw notFound(); }
  if (image && w) return new Response((await sharp(data).resize({ width: Math.min(1600, Math.max(40, w)), withoutEnlargement: true }).webp({ quality: 82 }).toBuffer()) as BodyInit, { headers: { ...head, "content-type": "image/webp" } });
  return new Response(data as BodyInit, { headers: { ...head, "content-type": a.mime_type, ...(image && !q.has("download") ? {} : { "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(q.get("name") ?? a.id)}.${a.storage_path.split(".").at(-1)}` }) } });
});
