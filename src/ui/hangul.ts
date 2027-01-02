const CHO = "ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ", JONG = ["", ..."ㄱㄲㄳㄴㄵㄶㄷㄹㄺㄻㄼㄽㄾㄿㅀㅁㅂㅄㅅㅆㅇㅈㅊㅋㅌㅍㅎ"];
const PAIR: Record<string, string> = { ㄳ: "ㄱㅅ", ㄵ: "ㄴㅈ", ㄶ: "ㄴㅎ", ㄺ: "ㄹㄱ", ㄻ: "ㄹㅁ", ㄼ: "ㄹㅂ", ㄽ: "ㄹㅅ", ㄾ: "ㄹㅌ", ㄿ: "ㄹㅍ", ㅀ: "ㄹㅎ", ㅄ: "ㅂㅅ" };
/** 뒤에 더 붙는 모음. 고를 치는 중이면 과, 괘, 괴도 찾는다. 번호는 유니코드의 중성 순서다. */
const MORE: Record<number, number> = { 8: 3, 13: 3, 18: 1 };
const code = (c: number, v: number, t: number) => String.fromCharCode(0xac00 + (c * 21 + v) * 28 + t);
const starts = (x: string) => { const c = CHO.indexOf(x); return `[${code(c, 0, 0)}-${code(c, 20, 27)}]`; };
const esc = (x: string) => x.replace(/[\\^$.*+?()[\]{}|/-]/g, "\\$&");
/** 마지막 글자는 아직 치는 중일 수 있다. 마버는 마법을, 맙은 마법을, 달은 닭을 찾는다. */
function typing(x: string) {
  const n = x.charCodeAt(0) - 0xac00; if (!(n >= 0 && n < 11172)) return esc(x);
  const c = Math.floor(n / 588), v = Math.floor((n % 588) / 28), t = n % 28; if (!t) return `[${code(c, v, 0)}-${code(c, v + (MORE[v] ?? 0), 27)}]`;
  const f = JONG[t], [keep, next] = PAIR[f] ? [...PAIR[f]] : ["", f], longer = JONG.flatMap((j, i) => (PAIR[j]?.[0] === f ? [code(c, v, i)] : []));
  return `(?:[${x}${longer.join("")}]|${code(c, v, JONG.indexOf(keep))}${starts(next)})`;
}
/** 초성과 치는 중인 글자까지 찾는다. 찾은 자리와 길이를 준다. 초성 사이의 띄어쓰기는 무시한다. */
export function finder(q: string): (text: string) => [number, number] | undefined {
  const l = [...q.normalize("NFC").trim()].flatMap((x) => [...(PAIR[x] ?? x)]), jamo = (x?: string) => !!x && CHO.includes(x);
  const re = new RegExp(l.map((x, i) => `${i && (jamo(x) || jamo(l[i - 1])) ? "\\s*" : ""}${jamo(x) ? `(?:${x}|${starts(x)})` : i === l.length - 1 ? typing(x) : esc(x)}`).join(""), "i");
  return (text) => { const m = re.exec(text); return m ? [m.index, m[0].length] : undefined; };
}
