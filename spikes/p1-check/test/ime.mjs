// CDP로 두벌식 조합 과정을 재현한다. 실제 OS 입력기를 대신하지는 못한다.
import { chromium } from "playwright"; import Database from "better-sqlite3"; import { ok, end, wait, setup, web } from "./lib.mjs";
const DB = "data/ime.db"; setup(DB); const srv = await web(4321, DB); const b = await chromium.launch();
const L = [..."ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ"], VV = { ㅘ: "ㅗ", ㅙ: "ㅗ", ㅚ: "ㅗ", ㅝ: "ㅜ", ㅞ: "ㅜ", ㅟ: "ㅜ", ㅢ: "ㅡ" }, V = [..."ㅏㅐㅑㅒㅓㅔㅕㅖㅗㅘㅙㅚㅛㅜㅝㅞㅟㅠㅡㅢㅣ"], T = ["", ..."ㄱㄲㄳㄴㄵㄶㄷㄹㄺㄻㄼㄽㄾㄿㅀㅁㅂㅄㅅㅆㅇㅈㅊㅋㅌㅍㅎ"];
const syl = (l, v, t = 0) => String.fromCharCode(0xac00 + (l * 21 + v) * 28 + t);
const LT = "린은 칼리안이 준 펜을 들었다. 황제가 값을 물었고 스승에게 배운 린이 답했다. 어린 린의 눈";
async function type(cdp, text, hook) {
  const ime = (t) => cdp.send("Input.imeSetComposition", { text: t, selectionStart: t.length, selectionEnd: t.length }), commit = (t) => cdp.send("Input.insertText", { text: t });
  const c = [...text]; let open = "";
  for (let i = 0; i < c.length; i++) {
    const n = c[i].charCodeAt(0) - 0xac00;
    if (n < 0 || n > 11171) { if (open) await commit(open); open = ""; await commit(c[i]); continue; }
    const l = Math.floor(n / 588), v = Math.floor((n % 588) / 28), t = n % 28;
    // 앞 글자에 이번 초성이 받침처럼 붙었다가 떨어지는 과정(도깨비불)
    if (open) { const p = open.charCodeAt(0) - 0xac00, ti = T.indexOf(L[l]); if (p % 28 === 0 && ti > 0) await ime(String.fromCharCode(open.charCodeAt(0) + ti)); await commit(open); }
    await ime(L[l]); const v0 = V.indexOf(VV[V[v]] ?? V[v]); if (v0 !== v) await ime(syl(l, v0)); await ime(syl(l, v)); if (t) await ime(c[i]);
    open = c[i]; if (hook) await hook(i);
  }
  if (open) await commit(open);
}
async function one(mode, hook, enter) {
  const pg = await b.newPage(); const err = []; pg.on("pageerror", (e) => err.push(e.message)); let saves = 0; pg.on("request", (r) => { if (r.method() === "PUT") saves++; });
  await pg.goto(`http://localhost:4321/?deco=${mode}`); await pg.waitForFunction(() => document.querySelector("#state").textContent === "준비됨");
  await pg.evaluate(() => { editor.commands.setContent("<p>첫 문단</p><p></p>"); editor.commands.focus("end"); });
  const cdp = await pg.context().newCDPSession(pg); await type(cdp, LT, hook && ((i) => hook(pg, i)));
  if (enter) { await pg.keyboard.press("Enter"); await type(cdp, "다음 줄"); }
  await wait(900); const r = await pg.evaluate(() => ({ t: editor.getText({ blockSeparator: "\n" }), dom: [...document.querySelectorAll(".ProseMirror p")].map((p) => p.textContent).join("\n"), names: [...document.querySelectorAll(".nm")].map((e) => e.textContent).join(), s: document.querySelector("#state").textContent }));
  const d = new Database(DB, { readonly: true }); const saved = d.prepare("SELECT content_text FROM episodes WHERE id='edit'").pluck().get(); d.close(); await pg.close(); return { ...r, err, saves, saved };
}
const slow = async () => wait(25), above = async (pg, i) => { await slow(); if (i % 9 === 4) await pg.evaluate(() => editor.view.dispatch(editor.state.tr.insertText("*", 1))); };
let minSaves = 99;
for (const [n, mode, hook, enter] of [["확장 없음", "off", slow], ["조합 끝난 뒤 이름 표시", "safe", slow, true], ["매번 이름 표시", "naive", slow, true], ["조합 중 다른 문단이 바뀜", "safe", above]]) {
  const r = await one(mode, hook, enter), want = (hook === above ? /^\**첫 문단\n/ : /^첫 문단\n/), body = r.t.replace(want, "");
  const good = body === LT + (enter ? "\n다음 줄" : "") && r.dom === r.t && !r.err.length; ok(mode === "naive" ? true : good, n, good ? `저장 ${r.saves}회` : JSON.stringify(r)); if (mode === "naive") console.log("   비교용 결과:", good ? "정상" : "깨짐");
  minSaves = Math.min(minSaves, r.saves); ok(r.saved === r.t.normalize("NFC") && r.s === "저장됨", "  DB에 저장된 글이 화면과 같음"); if (mode === "safe") ok(r.names === "린,칼리안,스승,린,린", "  이름 표시", r.names);
}
ok(minSaves >= 3, "쓰는 도중에도 저장이 일어남", `가장 적은 경우 ${minSaves}회`); await b.close(); srv.kill(); end();
