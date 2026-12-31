import { migrate } from "../src/server/db.ts";
const r = await migrate();
console.log(r.applied.length ? `적용: ${r.applied.join(", ")}${r.copy ? `\n변경 전 사본: ${r.copy}` : ""}` : "새로 적용할 변경이 없습니다.");
