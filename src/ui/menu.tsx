"use client";
import { Fragment, useEffect, useLayoutEffect, useRef } from "react";
import type { Editor } from "@tiptap/react";
import { toast } from "./parts.tsx";
import { BoldIcon, ClipboardPasteIcon, CopyIcon, ItalicIcon, Redo2Icon, ScissorsIcon, SeparatorHorizontalIcon, StickyNoteIcon, TextSelectIcon, Undo2Icon, type LucideIcon } from "lucide-react";

export type Menu = { x: number; y: number };
/** 서식과 장면 나누기를 지키려고 HTML이 있으면 HTML로 넣는다. 둘 다 평소 붙여넣기와 같은 길을 지난다. */
async function paste(ed: Editor) {
  try {
    const list = await navigator.clipboard.read(), read = async (type: string) => { const i = list.find((x) => x.types.includes(type)); return i && (await i.getType(type)).text(); }, html = await read("text/html"), text = html ? "" : await read("text/plain");
    ed.view.focus(); if (html) ed.view.pasteHTML(html); else if (text) ed.view.pasteText(text); else toast("붙여 넣을 글이 없습니다.");
  } catch { toast("브라우저가 클립보드 읽기를 막았습니다. Ctrl+V(Mac은 ⌘V)로 붙여 넣으세요."); }
}
/** 원고에서 마우스 오른쪽 버튼을 누르면 나오는 편집 메뉴 */
export function EditMenu({ at, editor: ed, memo, close }: { at: Menu; editor: Editor; memo: () => void; close: () => void }) {
  const ref = useRef<HTMLDivElement>(null), done = useRef(close), none = ed.state.selection.empty; done.current = close;
  useLayoutEffect(() => { const m = ref.current!; m.style.left = `${Math.max(8, Math.min(at.x, innerWidth - m.offsetWidth - 8))}px`; m.style.top = `${Math.max(8, Math.min(at.y, innerHeight - m.offsetHeight - 8))}px`; m.querySelector<HTMLElement>("button:enabled")?.focus({ preventScroll: true }); }, []);
  useEffect(() => {
    const out = (e: Event) => { if (!ref.current?.contains(e.target as Node)) done.current(); }, bye = () => done.current();
    document.addEventListener("pointerdown", out, true); document.addEventListener("wheel", out, true); addEventListener("resize", bye); addEventListener("blur", bye);
    return () => { document.removeEventListener("pointerdown", out, true); document.removeEventListener("wheel", out, true); removeEventListener("resize", bye); removeEventListener("blur", bye); };
  }, []);
  const groups: [string, LucideIcon, boolean, () => unknown][][] = [
    [["실행 취소", Undo2Icon, ed.can().undo(), () => ed.commands.undo()], ["다시 실행", Redo2Icon, ed.can().redo(), () => ed.commands.redo()]],
    [["잘라내기", ScissorsIcon, !none, () => document.execCommand("cut")], ["복사", CopyIcon, !none, () => document.execCommand("copy")], ["붙여넣기", ClipboardPasteIcon, true, () => paste(ed)], ["모두 선택", TextSelectIcon, !ed.isEmpty, () => ed.commands.selectAll()]],
    [["굵게", BoldIcon, !none, () => ed.commands.toggleBold()], ["기울임", ItalicIcon, !none, () => ed.commands.toggleItalic()]],
    [["장면 나누기", SeparatorHorizontalIcon, true, () => ed.commands.setHorizontalRule()], ["메모 달기", StickyNoteIcon, !none, memo]],
  ];
  return <div ref={ref} className="menu" role="menu" aria-label="원고 편집" onContextMenu={(e) => e.preventDefault()} onKeyDown={(e) => {
    if (e.key === "Escape" || e.key === "Tab") { e.preventDefault(); close(); ed.view.focus(); return; }
    const all = [...ref.current!.querySelectorAll<HTMLElement>("button:enabled")], i = all.indexOf(document.activeElement as HTMLElement), to = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: -1 }[e.key];
    if (to !== undefined) { e.preventDefault(); all.at(to % all.length)!.focus(); }
  }}>{groups.map((g, i) => <Fragment key={i}>{i > 0 && <hr />}{g.map(([name, I, ok, run]) => <button key={name} type="button" role="menuitem" tabIndex={-1} disabled={!ok} onClick={() => { close(); ed.view.focus(); void run(); }}><I />{name}</button>)}</Fragment>)}</div>;
}
