import { spawn, execSync } from "node:child_process";
let bad = 0;
export const ok = (c, m, x = "") => { console.log(c ? "통과" : "실패", m, x); if (!c) bad++; };
export const end = () => { console.log(bad ? `실패 ${bad}건` : "모두 통과"); process.exit(bad ? 1 : 0); };
export const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// 시험마다 DB와 포트를 따로 써서 서로 섞이지 않게 한다.
export function setup(db) { execSync("node setup.mjs", { env: { ...process.env, DB_PATH: db }, stdio: "ignore" }); }
export async function web(port, db, origin = `http://localhost:${port}`) {
  const p = spawn("node", ["node_modules/next/dist/bin/next", "start", "-p", port, "-H", "127.0.0.1"], { env: { ...process.env, DB_PATH: db, APP_ORIGIN: origin }, stdio: "ignore" });
  for (let i = 0; i < 100; i++) { try { await fetch(`http://127.0.0.1:${port}/api/episode`); return p; } catch { await wait(100); } }
  throw new Error("서버가 뜨지 않음");
}
