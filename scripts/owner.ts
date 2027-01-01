// 사용: node scripts/owner.ts setup [월 한도(달러)] | password | recover
import readline from "node:readline";
import { Writable } from "node:stream";
import { db } from "../src/server/db.ts";
import { createLink, setOwnerPassword } from "../src/server/auth.ts";
const [cmd, arg] = process.argv.slice(2);
const owner = db().prepare("SELECT id FROM users WHERE role='owner'").pluck().get() as string | undefined;
if (cmd === "setup") {
  if (owner) { console.error("소유자가 이미 있습니다. 로그인할 수 없다면 recover를 쓰세요."); process.exit(1); }
  const limit = Number(arg ?? 50);
  if (!(limit >= 0)) { console.error("월 한도는 0 이상의 숫자여야 합니다."); process.exit(1); }
  console.log(`24시간 안에 이 주소를 열어 소유자 패스키를 등록하세요. 한 번만 쓸 수 있습니다.\n${createLink("owner_setup", { limit: Math.round(limit * 1e6), hours: 24 })}`);
} else if (cmd === "recover") {
  if (!owner) { console.error("소유자가 없습니다. setup을 쓰세요."); process.exit(1); }
  console.log(`24시간 안에 이 주소를 열어 새 패스키를 등록하세요. 이전 패스키, 비밀번호, 로그인은 모두 지워집니다.\n${createLink("recovery", { userId: owner, hours: 24 })}`);
} else if (cmd === "password") {
  // 터미널 기록에 남지 않도록 비밀번호는 인자로 받지 않고, 입력하는 동안 보여 주지 않는다.
  const tty = !!process.stdin.isTTY; let hide = false;
  const rl = readline.createInterface({ input: process.stdin, terminal: tty, output: new Writable({ write(d, _, ok) { if (!hide) process.stdout.write(d); ok(); } }) }), lines = rl[Symbol.asyncIterator]();
  const ask = async (q: string, secret = false) => {
    process.stdout.write(q); hide = secret; const r = await lines.next(); hide = false; if (secret || !tty) process.stdout.write("\n");
    if (r.done) { console.error("취소했습니다. 바뀐 것은 없습니다."); process.exit(1); }
    return r.value;
  };
  const stop = (m: string) => { console.error(`${m} 바뀐 것은 없습니다.`); process.exit(1); };
  const email = (await ask("이메일: ")).trim().toLowerCase(); if (!/^\S+@\S+\.\S+$/.test(email)) stop("이메일 형식이 아닙니다.");
  const pw = await ask("비밀번호(12자 이상, 입력해도 보이지 않음): ", true); if (pw.length < 12 || pw.length > 200) stop("비밀번호는 12자 이상 200자 이하여야 합니다.");
  if (await ask("한 번 더: ", true) !== pw) stop("비밀번호가 서로 다릅니다.");
  rl.close();
  try { console.log(await setOwnerPassword(email, pw) === "created" ? "소유자를 만들었습니다. 월 AI 한도는 50달러이고 화면에서 바꿀 수 있습니다." : "소유자의 이메일과 비밀번호를 바꿨습니다. 기존 로그인은 모두 끊었고 패스키는 그대로입니다."); }
  catch (e) { stop((e as Error).message); }
} else { console.error("사용: node scripts/owner.ts setup [월 한도(달러)] | password | recover"); process.exit(1); }
