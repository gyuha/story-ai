import test from "node:test";
import assert from "node:assert/strict";
import { finder } from "../../src/ui/hangul.ts";

const cut = (q: string, t: string) => { const m = finder(q)(t); return m && t.slice(m[0], m[0] + m[1]); };
test("초성으로 찾고, 글자와 섞거나 띄어쓰기를 빼도 찾는다", () => {
  for (const [q, t, want] of [["ㅋㄹㅇ", "대공 칼리안은", "칼리안"], ["칼ㄹㅇ", "칼리안", "칼리안"], ["ㅂㅂㄷㄱ", "그는 북부 대공이다", "북부 대공"], ["ㄳ", "감시", "감시"], ["ㄲ", "꽃", "꽃"]]) assert.equal(cut(q, t), want, q);
  assert.equal(cut("ㅋㄹㅇ", "칼리"), undefined); assert.equal(cut("ㄱ", "꽃"), undefined);
});
test("치는 중인 마지막 글자로도 찾고, 앞 글자는 정확히 맞아야 한다", () => {
  for (const q of ["ㅁ", "마", "맙", "마버", "마법"]) assert.ok(cut(q, "마법을 쓰는 대가"), q);
  for (const [q, t] of [["고", "과거"], ["달", "닭"], ["갑", "값"], ["닭", "달걀"]]) assert.ok(cut(q, t), q); assert.equal(cut("마버", "맘법"), undefined); assert.equal(cut("값", "갑"), undefined);
});
test("영문은 대소문자를 가리지 않고, 기호는 글자 그대로 찾는다", () => { assert.equal(cut("ai", "새 AI"), "AI"); assert.equal(cut("a.b", "axb"), undefined); assert.equal(cut("(1", "규칙(1)"), "(1"); assert.equal(cut("[-]\\", "x[-]\\"), "[-]\\"); });
