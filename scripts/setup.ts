// 처음 설치할 때 한 번 실행한다. 이미 있는 비밀 값은 건드리지 않는다.
import { randomBytes } from "node:crypto";
import { migrate } from "../src/server/db.ts";
import { makeSecret } from "../src/server/secrets.ts";
import { makeSealKey } from "../src/server/ai/seal.ts";
const make = (name: string, value: () => string, what: string) => { if (makeSecret(name, value)) console.log(`${what} 비밀 값을 만들었습니다.`); };
make("AUTH_SECRET", () => randomBytes(48).toString("base64url"), "로그인 서명용");
make("AI_KEY_SECRET", makeSealKey, "사용자의 AI 키 보관용");
const r = await migrate();
console.log(r.applied.length ? `DB 준비: ${r.applied.join(", ")}` : "DB가 이미 최신입니다.");
