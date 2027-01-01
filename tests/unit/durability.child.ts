// 저장을 확인할 때마다 버전을 출력한다. 부모가 아무 때나 강제 종료한다.
import { para, person } from "../helpers.ts";
const a = await person("w"), w = await a.post("/works", { title: "강제 종료" });
let v = 1;
for (;;) { v = (await a.put(`/works/${w.id}/episodes/${w.episodeId}`, { version: v, doc: para(`저장 ${v + 1}`, "가".repeat(20000)) })).version; process.stdout.write(`${v}\n`); }
