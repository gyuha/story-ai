"use client";
import { useEffect, useRef, useState } from "react";
import { EditorContent, useEditor, Extension } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import type { Node } from "@tiptap/pm/model";

// 단어의 시작이고, 뒤가 조사이거나 단어의 끝일 때만 이름으로 본다.
const JOSA = "은|는|이|가|을|를|의|에|에게|에게서|와|과|도|만|로|으로|아|야|께서|이다|이었다|였다";
const NAME = new RegExp(`(?<![가-힣])(칼리안|스승|린)(?=(?:${JOSA})?(?![가-힣]))`, "g");
function find(doc: Node) {
  const out: Decoration[] = [];
  doc.descendants((n, pos) => { if (n.isText) for (const m of n.text!.matchAll(NAME)) out.push(Decoration.inline(pos + m.index, pos + m.index + m[0].length, { class: "nm", style: "border-bottom:1px dotted #46555e" })); });
  return DecorationSet.create(doc, out);
}
// naive: 바뀔 때마다 다시 찾는다. safe: 한글 조합이 끝난 뒤에 다시 찾는다.
const names = (mode: string) => Extension.create({
  name: "names",
  addProseMirrorPlugins() {
    const key = new PluginKey("names"); const editor = this.editor;
    return [new Plugin({
      key,
      state: {
        init: (_, s) => find(s.doc),
        apply: (tr, old, _p, s) => tr.getMeta(key) ? find(s.doc) : !tr.docChanged ? old
          : mode === "safe" && editor.view.composing ? old.map(tr.mapping, tr.doc) : find(s.doc),
      },
      props: {
        decorations(s) { return this.getState(s); },
        handleDOMEvents: { compositionend(view) { setTimeout(() => { if (!view.isDestroyed && !view.composing) view.dispatch(view.state.tr.setMeta(key, true)); }, 60); return false; } },
      },
    })];
  },
});

export default function Editor({ deco }: { deco: string }) {
  const [count, setCount] = useState(0), [state, setState] = useState("불러오는 중"), [run, setRun] = useState("");
  const version = useRef(0), timer = useRef<ReturnType<typeof setTimeout>>(undefined), busy = useRef(false), dirty = useRef(false), since = useRef(0);
  const editor = useEditor({
    immediatelyRender: false,
    extensions: deco === "off" ? [StarterKit] : [StarterKit, names(deco)],
    onUpdate: ({ editor }) => { setCount([...editor.getText()].length); if (!dirty.current) since.current = Date.now(); dirty.current = true; clearTimeout(timer.current);
      // 쉬지 않고 써도 최대 400ms(시험용 값)마다 저장한다.
      if (Date.now() - since.current > 400) save(); else timer.current = setTimeout(() => save(), 200); },
  });
  async function save() {
    if (busy.current || !editor || !dirty.current) return;
    busy.current = true; dirty.current = false; setState("저장 중");
    try {
      const r = await fetch("/api/episode", { method: "PUT", body: JSON.stringify({ version: version.current, json: editor.getJSON(), text: editor.getText({ blockSeparator: "\n" }) }) });
      if (r.ok) { version.current = (await r.json()).version; setState("저장됨"); } else setState("충돌");
    } catch { dirty.current = true; setState("연결 끊김"); }
    busy.current = false; if (dirty.current) timer.current = setTimeout(save, 200);
  }
  useEffect(() => {
    if (!editor) return;
    (window as any).editor = editor;
    fetch("/api/episode").then((r) => r.json()).then((e) => { version.current = e.version; editor.commands.setContent(JSON.parse(e.content_json), { emitUpdate: false }); setState("준비됨"); });
  }, [editor]);
  useEffect(() => {
    const p = new URLSearchParams(location.search), id = p.get("run"); if (!id) return;
    let text = "", at = "0", seen = Date.now(), es: EventSource, retry: ReturnType<typeof setTimeout>; const w = window as any, beat = p.get("beat") !== "0"; w.opens = 0;
    const plain = p.get("plain") === "1"; // 시험 비교용: 직접 재연결을 끈다
    const connect = () => {
      seen = Date.now(); es = new EventSource(`/api/runs/${id}/stream?from=${at}${beat ? "" : "&beat=0"}`);
      es.onopen = () => { w.opens++; seen = Date.now(); };
      es.onmessage = (m) => { seen = Date.now(); at = m.lastEventId; text += JSON.parse(m.data); setRun(text); };
      es.addEventListener("beat", () => { seen = Date.now(); });
      es.addEventListener("done", () => { stop(); w.runDone = true; });
      // 502 같은 응답을 받으면 EventSource는 스스로 다시 연결하지 않는다.
      es.onerror = () => { if (!plain && es.readyState === EventSource.CLOSED) { clearTimeout(retry); retry = setTimeout(connect, 2000); } };
    };
    // 연결은 열려 있는데 신호가 오지 않는 상태를 찾아 다시 연결한다.
    const watch = setInterval(() => { if (beat && !plain && Date.now() - seen > 40000) { es.close(); clearTimeout(retry); connect(); } }, 5000);
    const stop = () => { clearInterval(watch); clearTimeout(retry); es.close(); };
    connect();
    return stop;
  }, []);
  return <main>
    <p style={{ fontFamily: "sans-serif", fontSize: 14 }}><span id="state">{state}</span>, <span id="count">{count}</span>자</p>
    <EditorContent editor={editor} style={{ border: "1px solid #8d9ea8", padding: 20 }} />
    <pre id="run" style={{ whiteSpace: "pre-wrap" }}>{run}</pre>
  </main>;
}
