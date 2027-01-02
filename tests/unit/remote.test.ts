import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
process.env.APP_ORIGIN = "https://write.example.com";
const { DIR, person, setSetting } = await import("../helpers.ts"), { makeSecret } = await import("../../src/server/secrets.ts"), { makeSealKey, publicOf } = await import("../../src/server/ai/seal.ts");

test("공개 주소로 올린 앱에서는 ChatGPT 구독을 연결할 수 없다", async () => {
  const a = await person("far"); setSetting("ai_seal", publicOf(makeSealKey())); assert.equal((await a.get("/ai")).chatgpt, false); assert.equal((await a.post("/ai/chatgpt", {}, 409)).code, "not_local"); await a.post("/ai/chatgpt/finish", { state: "x", code: "c" }, 409);
});
test("비밀 값은 없을 때만 만들고, 본인만 읽게 한다", () => {
  const f = path.join(DIR, "secrets", "NEW_SECRET"); assert.equal(makeSecret("NEW_SECRET", () => "하나"), true); assert.equal(makeSecret("NEW_SECRET", () => "둘"), false); assert.equal(fs.readFileSync(f, "utf8"), "하나"); assert.equal(fs.statSync(f).mode & 0o777, 0o600);
});
