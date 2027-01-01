import fs from "node:fs";
import path from "node:path";

const DIR = path.resolve(process.env.SECRETS_DIR ?? "secrets");
/** 환경 변수가 없으면 비밀 폴더의 같은 이름 파일을 읽는다. 값은 어디에도 출력하지 않는다. */
export function secret(name: string): string | undefined {
  const env = process.env[name]?.trim();
  if (env) return env;
  try { return fs.readFileSync(path.join(DIR, name), "utf8").trim() || undefined; } catch { return undefined; }
}
export const APP_ORIGIN = new URL(process.env.APP_ORIGIN ?? "http://localhost:4400").origin;
