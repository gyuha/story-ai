import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import sharp from "sharp";
import { GENRES, guess, PRESETS } from "../../src/ui/presets.ts";

test("F-IMG-6 샘플 화풍마다 그림과 내용이 있고, 장르마다 고를 것이 있다", async () => {
  assert.equal(PRESETS.length, 40); for (const k of ["id", "name", "guide"] as const) assert.equal(new Set(PRESETS.map((x) => x[k])).size, 40, k);
  for (const x of PRESETS) { for (const k of ["선", "색", "빛과 명암", "질감", "인물", "배경"]) assert.ok(x.guide.includes(`\n- ${k}: `), `${x.id} ${k}`); assert.ok(x.avoid.length > 30, x.id); }
  assert.deepEqual(fs.readdirSync("public/styles").sort(), PRESETS.map((x) => `${x.id}.webp`).sort());
  for (const x of PRESETS) { const m = await sharp(`public/styles/${x.id}.webp`).metadata(); assert.deepEqual([m.format, m.width, m.height], ["webp", 448, 616], x.id); for (const g of x.genres.split(" ")) assert.ok(GENRES.some((y) => y[0] === g), g); }
  for (const [g] of GENRES) assert.ok(PRESETS.filter((x) => x.genres.split(" ").includes(g)).length >= 4, g);
});
test("적어 둔 장르를 줄거리보다 먼저 본다", () => { assert.equal(guess("로맨스 판타지", "무림"), "rofan"); assert.equal(guess("", "무림의 밤"), "murim"); assert.equal(guess("현대 판타지"), "modern"); assert.equal(guess("", "324"), ""); });
