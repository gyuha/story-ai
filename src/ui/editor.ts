import { Extension, Mark, mergeAttributes } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { closeHistory } from "@tiptap/pm/history";
import { Plugin, PluginKey, type EditorState } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import { Fragment, Slice, type Node } from "@tiptap/pm/model";
import { SCENE, type Doc } from "../shared/doc.ts";
import { matcher, type Named } from "../shared/mentions.ts";

const Memo = Mark.create({
  name: "memo", inclusive: false, excludes: "",
  addAttributes: () => ({ id: { default: "", parseHTML: (e) => e.getAttribute("data-memo") }, text: { default: "", parseHTML: (e) => e.getAttribute("data-text") } }),
  parseHTML: () => [{ tag: "span[data-memo]" }],
  renderHTML: ({ HTMLAttributes: { id, text, ...a } }) => ["span", mergeAttributes(a, { "data-memo": id, "data-text": text, class: "memo", title: `메모: ${text}` }), 0],
});

/** docText의 글자 위치와 편집기 안의 위치를 서로 바꾼다. */
const size = (n: Node) => (n.isTextblock ? n.content.size : SCENE.length);
export function toPos(doc: Node, off: number): number {
  let at = 0, out = doc.content.size;
  doc.forEach((n, pos) => { if (at >= 0) { const s = size(n); if (off <= at + s) { out = n.isTextblock ? pos + 1 + off - at : off === at ? pos : pos + 1; at = -1; } else at += s + 1; } });
  return out;
}
export function toOff(doc: Node, pos: number): number {
  let at = 0, out = -1;
  doc.forEach((n, p) => { if (out >= 0) return; const s = size(n), end = p + n.nodeSize; if (pos < end || (pos === end && n === doc.lastChild)) out = n.isTextblock ? at + Math.min(s, Math.max(0, pos - p - 1)) : at + (pos > p ? s : 0); at += s + 1; });
  return out < 0 ? Math.max(0, at - 1) : out;
}
export const text = (doc: Node) => { const out: string[] = []; doc.forEach((n) => { out.push(n.isTextblock ? n.textBetween(0, n.content.size, "\n", "\n") : SCENE); }); return out.join("\n"); };

/** 커서가 있는 문단의 끝. AI 글은 문장이나 낱말을 가르지 않고 여기에 들어간다. */
export const paraEnd = (t: string, off: number) => { const i = t.indexOf("\n", off); return i < 0 ? t.length : i; };
/** 자리를 알아볼 수 있게 그 앞에 있는 글의 끝부분을 준다. */
export const tail = (before: string) => { const l = before.trimEnd().split("\n").at(-1)!; return l.length > 18 ? `…${l.slice(-18)}` : l; };
/** 제안을 만든 뒤 다른 곳을 고쳐 자리가 밀렸어도, 그 자리의 글이 그대로면 찾아낸다. */
export function locate(t: string, p: { original: string; value: { from: number; before: string; after: string } }): { from: number; to: number } | null {
  const { from, before, after } = p.value, key = before + p.original + after, at = (i: number) => ({ from: i, to: i + p.original.length }), i = from - before.length;
  if (t.slice(Math.max(0, i), from + p.original.length + after.length) === key && (before || from === 0) && (after || from + p.original.length === t.length)) return at(from);
  const n = key ? t.indexOf(key) : -1; return n >= 0 && t.indexOf(key, n + 1) < 0 && (before || n === 0) && (after || n + key.length === t.length) ? at(n + before.length) : null;
}

const names = new PluginKey<DecorationSet>("names"), spots = new PluginKey<DecorationSet>("spots"), fresh = new PluginKey<DecorationSet>("fresh"), slots = new PluginKey<DecorationSet>("slots");
export type Spot = { from: number; to: number; cls: string };
export type Slot = { at: number; label: string };
export const setSpots = (v: EditorView, list: Spot[]) => v.dispatch(v.state.tr.setMeta(spots, list));
/** 방금 들어간 글 */
export const setFresh = (v: EditorView, list: Spot[]) => { if (!v.isDestroyed) v.dispatch(v.state.tr.setMeta(fresh, list)); };
/** 아직 수락하지 않은 글이 들어갈 자리 */
export const setSlots = (v: EditorView, list: Slot[]) => v.dispatch(v.state.tr.setMeta(slots, list));
export const refreshNames = (v: EditorView) => { if (!v.isDestroyed && !v.composing) v.dispatch(v.state.tr.setMeta(names, true)); };
const deco = (doc: Node, l: Spot[]) => DecorationSet.create(doc, l.filter((s) => s.to > s.from).map((s) => Decoration.inline(toPos(doc, s.from), toPos(doc, s.to), { class: s.cls })));

const slotDeco = (doc: Node, l: Slot[]) => DecorationSet.create(doc, l.map((s) => { const p = toPos(doc, s.at), r = doc.resolve(p), pos = r.depth && r.parentOffset === r.parent.content.size ? r.after() : p; return Decoration.widget(pos, () => { const d = document.createElement("div"); d.className = "slot"; d.dataset.label = s.label; return d; }, { side: 1, key: `${s.at}:${s.label}` }); }));
/** 밖에서 정해 주는 표시. 원고를 고치면 함께 밀린다. */
const layer = <T,>(key: PluginKey<DecorationSet>, make: (doc: Node, list: T[]) => DecorationSet) => new Plugin({
  key, state: { init: () => DecorationSet.empty, apply: (tr, old) => { const m = tr.getMeta(key) as T[] | undefined; return m ? make(tr.doc, m) : tr.docChanged ? old.map(tr.mapping, tr.doc) : old; } },
  props: { decorations: (s) => key.getState(s) },
});

/** 이름 표시는 입력이 멈춘 뒤에만 다시 찾는다. 한글 조합 중에는 건드리지 않는다. */
const Names = (get: () => Named[]) => Extension.create({
  name: "names",
  addProseMirrorPlugins() {
    let find: ReturnType<typeof matcher>, made: Named[] | undefined;
    const all = (s: EditorState) => { const n = get(); if (n !== made) { find = matcher(n); made = n; } return deco(s.doc, find(text(s.doc)).map((m) => ({ from: m.at, to: m.at + m.len, cls: "nm" }))); };
    return [new Plugin({
      key: names, state: { init: (_, s) => all(s), apply: (tr, old, _o, s) => (tr.getMeta(names) ? all(s) : tr.docChanged ? old.map(tr.mapping, tr.doc) : old) },
      props: { decorations: (s) => names.getState(s) },
      view: () => { let t: ReturnType<typeof setTimeout>; const wait = (v: EditorView) => { clearTimeout(t); t = setTimeout(() => (v.composing ? wait(v) : refreshNames(v)), 400); };
        return { update: (v, prev) => { if (!prev.doc.eq(v.state.doc)) wait(v); }, destroy: () => clearTimeout(t) }; },
    }), layer(spots, deco), layer(fresh, deco), layer(slots, slotDeco)];
  },
});
/** 다른 곳에서 복사한 글: 빈 줄을 지키고, 풀어 쓴 한글(NFD)을 합친다. */
const Paste = Extension.create({
  name: "paste",
  addProseMirrorPlugins() {
    const { schema } = this.editor;
    return [new Plugin({ props: {
      transformPastedHTML: (h) => h.normalize("NFC"),
      clipboardTextParser: (t) => new Slice(Fragment.from(t.normalize("NFC").replace(/\r\n?/g, "\n").split("\n").map((l) => l.trim() === SCENE ? schema.nodes.horizontalRule.create() : schema.nodes.paragraph.create(null, l ? schema.text(l) : null))), 1, 1),
    } })];
  },
});
export const extensions = (get: () => Named[]) => [
  StarterKit.configure({ blockquote: false, bulletList: false, code: false, codeBlock: false, heading: false, link: false, listItem: false, listKeymap: false, orderedList: false, strike: false, underline: false, trailingNode: false }),
  Memo, Names(get), Paste,
];
/** 바뀐 부분만 바꿔서 커서와 되돌리기 기록을 지킨다. 앞뒤 입력과 따로 되돌린다. */
export function applyDoc(v: EditorView, doc: Doc) {
  const next = v.state.schema.nodeFromJSON(doc), a = v.state.doc.content.findDiffStart(next.content); if (a === null) return;
  const e = v.state.doc.content.findDiffEnd(next.content)!; let { a: x, b: y } = e; const over = a - Math.min(x, y); if (over > 0) { x += over; y += over; }
  v.dispatch(closeHistory(v.state.tr.replace(a, x, next.slice(a, y)).setMeta("remote", true)));
}
