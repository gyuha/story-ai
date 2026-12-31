// 사용: node scripts/owner.ts setup [월 한도(달러)] | recover
import { db } from "../src/server/db.ts";
import { createLink } from "../src/server/auth.ts";
const [cmd, arg] = process.argv.slice(2);
const owner = db().prepare("SELECT id FROM users WHERE role='owner'").pluck().get() as string | undefined;
if (cmd === "setup") {
  if (owner) { console.error("소유자가 이미 있습니다. 로그인할 수 없다면 recover를 쓰세요."); process.exit(1); }
  const limit = Number(arg ?? 50);
  if (!(limit >= 0)) { console.error("월 한도는 0 이상의 숫자여야 합니다."); process.exit(1); }
  console.log(`24시간 안에 이 주소를 열어 소유자 패스키를 등록하세요. 한 번만 쓸 수 있습니다.\n${createLink("owner_setup", { limit: Math.round(limit * 1e6), hours: 24 })}`);
} else if (cmd === "recover") {
  if (!owner) { console.error("소유자가 없습니다. setup을 쓰세요."); process.exit(1); }
  console.log(`24시간 안에 이 주소를 열어 새 패스키를 등록하세요. 이전 패스키와 로그인은 모두 지워집니다.\n${createLink("recovery", { userId: owner, hours: 24 })}`);
} else { console.error("사용: node scripts/owner.ts setup [월 한도(달러)] | recover"); process.exit(1); }
