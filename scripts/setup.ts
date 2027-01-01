// 처음 설치할 때 한 번 실행한다. 이미 있는 비밀 값은 건드리지 않는다.
import fs from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { migrate } from "../src/server/db.ts";
import { secret } from "../src/server/secrets.ts";
if (!secret("AUTH_SECRET")) {
  const dir = path.resolve(process.env.SECRETS_DIR ?? "secrets");
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.writeFileSync(path.join(dir, "AUTH_SECRET"), randomBytes(48).toString("base64url"), { mode: 0o600, flag: "wx" });
  console.log("로그인 서명용 비밀 값을 만들었습니다.");
}
const r = await migrate();
console.log(r.applied.length ? `DB 준비: ${r.applied.join(", ")}` : "DB가 이미 최신입니다.");
