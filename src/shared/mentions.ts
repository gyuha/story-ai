// 원고에서 설정 이름을 찾는다. AI를 쓰지 않는다.
export type Named = { id: string; name: string; aliases: string[] };
export type Mention = { id: string; at: number; len: number };

// 이름 뒤에 붙을 수 있는 말. 둘까지 겹칠 수 있다(예: 에게+는).
const TAIL = ["에게서", "으로서", "으로써", "이라는", "이라고", "이었다", "에게", "에서", "께서", "으로", "로서", "로써", "까지", "부터", "보다", "처럼", "마저", "조차", "밖에", "한테", "하고", "이나", "라도", "라는", "라고", "이란", "이며", "이다", "였다", "이여",
  "은", "는", "이", "가", "을", "를", "의", "에", "와", "과", "도", "만", "로", "아", "야", "나", "랑", "씨", "님", "들", "란", "며", "라", "여", "요"].join("|");
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const W = "0-9A-Za-z가-힣";

/** 단어의 시작이고, 뒤가 조사이거나 단어의 끝일 때만 이름으로 본다. */
export function matcher(entries: Named[]): (text: string) => Mention[] {
  const owner = new Map<string, string>();
  for (const e of entries) for (const n of [e.name, ...e.aliases]) { const k = n.normalize("NFC").trim(); if (k && !owner.has(k)) owner.set(k, e.id); }
  if (!owner.size) return () => [];
  const names = [...owner.keys()].sort((a, b) => b.length - a.length).map(esc).join("|");
  const re = new RegExp(`(?<![${W}])(?:${names})(?=(?:${TAIL}){0,2}(?![${W}]))`, "g");
  return (text) => Array.from(text.matchAll(re), (m) => ({ id: owner.get(m[0])!, at: m.index, len: m[0].length }));
}
