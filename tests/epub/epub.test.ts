// 준비: .tools/epubcheck/epubcheck.jar (https://github.com/w3c/epubcheck/releases), Java
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { DIR, para, person } from "../helpers.ts";

test("F-OUT-3 표지와 차례가 있는 EPUB이 EPUBCheck 오류와 경고 없이 만들어진다", async () => {
  const a = await person("writer"), w = await a.post("/works", { title: "검은 용의 <필경사> & \"린\"" }), W = `/works/${w.id}`;
  await a.put(`${W}/episodes/${w.episodeId}`, { version: 1, doc: { type: "doc", content: [...para("“아직 안 갔군.”", "", "끝 & <시작>\u0001").content, { type: "horizontalRule" }, { type: "paragraph", content: [{ type: "text", text: "굵게", marks: [{ type: "bold" }, { type: "italic" }] }, { type: "hardBreak" }, { type: "text", text: "메모한 곳", marks: [{ type: "memo", attrs: { id: "1", text: "비밀" } }] }] }] } });
  const v = (await a.post(`${W}/volumes`, { title: "2권 황도의 겨울" })).id; for (let i = 0; i < 3; i++) await a.post(`${W}/episodes`, { volumeId: v, title: `${i + 2}화` });
  for (const [scope, id] of [["work", ""], ["volume", v]]) {
    const r = await a.raw("GET", `${W}/export?format=epub&scope=${scope}&id=${id}`), f = path.join(DIR, `${scope}.epub`); assert.equal(r.status, 200); fs.writeFileSync(f, Buffer.from(await r.raw.arrayBuffer()));
    const c = spawnSync("java", ["-jar", ".tools/epubcheck/epubcheck.jar", "--failonwarnings", f], { encoding: "utf8" });
    assert.equal(c.status, 0, c.stdout + c.stderr); assert.ok(!fs.readFileSync(f).includes("비밀"));
  }
});
