// 원고 문서의 모양과 글자 위치 계산. 브라우저, 웹 서버, 작업자가 같은 코드를 쓴다.
export type Mark = { type: "bold" | "italic" | "memo"; attrs?: { id: string; text: string } };
export type Inline = { type: "text"; text: string; marks?: Mark[] } | { type: "hardBreak" };
export type Block = { type: "paragraph"; content?: Inline[] } | { type: "horizontalRule" };
export type Doc = { type: "doc"; content: Block[] };

export const SCENE = "***";
export const EMPTY: Doc = { type: "doc", content: [{ type: "paragraph" }] };

const MARKS = ["bold", "italic", "memo"];
/** 허용한 구조만 남긴다. 모르는 노드가 있으면 조용히 버리지 않고 거부한다. */
export function cleanDoc(raw: unknown): Doc {
  const fail = (): never => { throw new Error("원고 형식이 올바르지 않습니다."); };
  const d = raw as { type?: string; content?: unknown[] };
  if (d?.type !== "doc" || !Array.isArray(d.content)) return fail();
  const content = d.content.map((b): Block => {
    const n = b as { type?: string; content?: unknown[] };
    if (n?.type === "horizontalRule") return { type: "horizontalRule" };
    if (n?.type !== "paragraph") return fail();
    const inl = (n.content ?? []).map((i): Inline => {
      const t = i as { type?: string; text?: unknown; marks?: unknown[] };
      if (t?.type === "hardBreak") return { type: "hardBreak" };
      if (t?.type !== "text" || typeof t.text !== "string" || !t.text) return fail();
      const marks = (t.marks ?? []).map((m): Mark => {
        const k = m as { type?: string; attrs?: Record<string, unknown> };
        if (!MARKS.includes(k?.type ?? "")) return fail();
        return k.type === "memo" ? { type: "memo", attrs: { id: String(k.attrs?.id ?? "").slice(0, 60), text: String(k.attrs?.text ?? "").slice(0, 5000).normalize("NFC") } } : { type: k.type as "bold" };
      });
      return { type: "text", text: t.text.normalize("NFC").replace(/[\r\n]+/g, " "), ...(marks.length ? { marks } : {}) };
    });
    return inl.length ? { type: "paragraph", content: inl } : { type: "paragraph" };
  });
  return { type: "doc", content: content.length ? content : [{ type: "paragraph" }] };
}

export const blockText = (b: Block) => b.type === "horizontalRule" ? SCENE : (b.content ?? []).map((i) => (i.type === "text" ? i.text : "\n")).join("");
/** 메모를 뺀 본문. 문단은 줄바꿈 하나로 잇는다. */
export const docText = (d: Doc) => d.content.map(blockText).join("\n");
export function count(text: string) {
  const body = text.split("\n").filter((l) => l !== SCENE).join("");
  return { all: [...body].length, noSpace: [...body.replace(/\s/g, "")].length };
}
export function fromText(text: string): Doc {
  const lines = text.normalize("NFC").replace(/\r\n?/g, "\n").split("\n");
  return { type: "doc", content: lines.map((l): Block => l.trim() === SCENE ? { type: "horizontalRule" } : l ? { type: "paragraph", content: [{ type: "text", text: l }] } : { type: "paragraph" }) };
}

const len = (i: Inline) => (i.type === "text" ? i.text.length : 1);
function cut(list: Inline[], from: number, to: number): Inline[] {
  const out: Inline[] = []; let at = 0;
  for (const i of list) {
    const a = Math.max(from, at) - at, b = Math.min(to, at + len(i)) - at;
    if (b > a) out.push(i.type === "text" ? { ...i, text: i.text.slice(a, b) } : i);
    at += len(i);
  }
  return out;
}
const p = (content: Inline[]): Block => (content.length ? { type: "paragraph", content } : { type: "paragraph" });

/** docText 기준 위치 [from, to)를 text로 바꾼다. 범위 밖의 꾸밈과 메모는 그대로 둔다. */
export function replaceRange(d: Doc, from: number, to: number, text: string): Doc {
  const starts: number[] = []; let at = 0;
  for (const b of d.content) { starts.push(at); at += blockText(b).length + 1; }
  const find = (pos: number) => { let i = starts.length - 1; while (i > 0 && starts[i] > pos) i--; return i; };
  const a = find(from), z = find(to);
  const inl = (b: Block) => (b.type === "paragraph" ? b.content ?? [] : []);
  const first = d.content[a], last = d.content[z];
  // 장면 구분선 안쪽을 가리키면 구분선은 지키고 그 뒤에 넣는다.
  const head = first.type === "paragraph" ? cut(inl(first), 0, from - starts[a]) : [];
  const tail = last.type === "paragraph" ? cut(inl(last), to - starts[z], Infinity) : [];
  const mid = text ? fromText(text).content : [p([])];
  const firstMid = mid[0], lastMid = mid[mid.length - 1];
  const out: Block[] = [];
  if (first.type === "horizontalRule" && a === z) out.push(first);
  if (mid.length === 1 && firstMid.type === "paragraph") out.push(p([...head, ...inl(firstMid), ...tail]));
  else {
    if (firstMid.type === "paragraph") out.push(p([...head, ...inl(firstMid)])); else { if (head.length) out.push(p(head)); out.push(firstMid); }
    out.push(...mid.slice(1, -1));
    if (lastMid.type === "paragraph") out.push(p([...inl(lastMid), ...tail])); else { out.push(lastMid); if (tail.length) out.push(p(tail)); }
  }
  return { type: "doc", content: [...d.content.slice(0, a), ...out, ...d.content.slice(z + 1)] };
}
