import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ProviderError, type Call, type Hooks, type Provider, type Reply } from "../types.ts";

// 이 서버에 설치된 Claude Code를 고치지 않고 그대로 실행한다. 로그인은 소유자가 터미널에서 하고, 앱은 로그인 정보를 읽거나 저장하지 않는다.
const PASS = ["HOME", "USER", "LOGNAME", "LANG", "TMPDIR", "CLAUDE_CONFIG_DIR", "CLAUDE_CODE_OAUTH_TOKEN", "HTTPS_PROXY", "NO_PROXY"];
/** 앱의 비밀 값과 API 키는 넘기지 않는다. API 키가 있으면 구독이 아니라 그 키로 청구된다. pm2의 PATH에는 설치 폴더가 없을 수 있어 더한다. */
const env = () => ({ ...Object.fromEntries(PASS.flatMap((k) => (process.env[k] ? [[k, process.env[k]]] : []))), PATH: [process.env.PATH, path.join(os.homedir(), ".local/bin"), "/opt/homebrew/bin", "/usr/local/bin"].join(":") }) as unknown as NodeJS.ProcessEnv;

/** 한 줄씩 받아 넘긴다. 프로젝트 지침을 읽지 않도록 빈 폴더에서 실행한다. */
async function claude(args: string[], o: { input?: string; signal?: AbortSignal; env?: Record<string, string>; line: (l: string) => void }) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "story-claude-"));
  try {
    await new Promise<void>((ok, no) => {
      const p = spawn("claude", args, { cwd, env: { ...env(), ...o.env }, stdio: ["pipe", "pipe", "ignore"] }); let rest = "", hard: NodeJS.Timeout | undefined;
      const stop = () => { p.kill(); hard = setTimeout(() => p.kill("SIGKILL"), 5000); }; if (o.signal?.aborted) stop(); o.signal?.addEventListener("abort", stop);
      p.on("error", (e) => no(new ProviderError((e as NodeJS.ErrnoException).code === "ENOENT" ? "cli_missing" : "provider")));
      p.stdout.setEncoding("utf8").on("data", (d: string) => { const all = (rest + d).split("\n"); rest = all.pop()!; for (const l of all) if (l) o.line(l); });
      p.on("close", () => { clearTimeout(hard); o.signal?.removeEventListener("abort", stop); if (o.signal?.aborted) return no(o.signal.reason); if (rest) o.line(rest); ok(); });
      p.stdin.on("error", () => {}); p.stdin.end(o.input ?? "");
    });
  } finally { fs.rmSync(cwd, { recursive: true, force: true }); }
}
/** 설치와 로그인을 확인하고 어느 계정인지 알려 준다. 모델에 묻지 않아 사용량이 들지 않는다. */
export async function whoami(): Promise<{ email?: string; plan?: string }> {
  let out = ""; await claude(["auth", "status"], { signal: AbortSignal.timeout(20_000), line: (l) => { out += l; } });
  let d: { loggedIn?: boolean; email?: string; subscriptionType?: string }; try { d = JSON.parse(out); } catch { throw new ProviderError("provider"); }
  if (!d.loggedIn) throw new ProviderError("cli_login"); return { email: d.email, plan: d.subscriptionType };
}

const CODES: Record<string, string> = { authentication_failed: "cli_login", oauth_org_not_allowed: "cli_login", rate_limit: "cli_limit", billing_error: "cli_limit", invalid_request: "provider_rejected", model_not_found: "provider_rejected", server_error: "overloaded", overloaded: "overloaded" };
type Line = { type: string; subtype?: string; error?: string; is_error?: boolean; structured_output?: unknown; usage?: { input_tokens: number; output_tokens: number; cache_read_input_tokens: number; cache_creation_input_tokens: number };
  message?: { content: { type: string; text?: string }[] }; event?: { type: string; delta?: { type?: string; text?: string; stop_reason?: string } } };
export const claudeCode: Provider = { async run(c: Call, h: Hooks): Promise<Reply> {
  let text = "", failed: string | undefined, refused = false, end: Line | undefined;
  const done = (stop: Reply["stop"]): Reply => ({ stop, text, segments: [{ text, sources: [] }], native: [], json: end?.structured_output });
  const content = c.parts.map((p) => ("text" in p ? { type: "text", text: p.text } : { type: "image", source: { type: "base64", media_type: p.mime, data: p.data } }));
  await claude(["-p", "--model", c.model, "--effort", c.effort, "--system-prompt", c.system, ...(c.schema ? ["--json-schema", JSON.stringify(c.schema.schema)] : []),
    // 도구, 개인 설정, 훅, 플러그인을 끄고 대화를 디스크에 남기지 않는다.
    "--tools", "", "--safe-mode", "--strict-mcp-config", "--setting-sources", "", "--no-session-persistence", "--input-format", "stream-json", "--output-format", "stream-json", "--include-partial-messages", "--verbose"],
  { input: `${JSON.stringify({ type: "user", message: { role: "user", content } })}\n`, signal: h.signal, env: { CLAUDE_CODE_MAX_OUTPUT_TOKENS: String(c.maxOutput) }, line: (l) => {
    let e: Line; try { e = JSON.parse(l); } catch { return; }
    if (e.type === "stream_event") { const d = e.event?.delta; if (d?.type === "text_delta" && d.text) h.onText(d.text); if (d?.stop_reason === "refusal") refused = true; }
    // 오류도 모델의 답과 같은 모양으로 온다. 원고에 섞이지 않게 걸러 낸다.
    else if (e.type === "assistant") { if (e.error) failed = e.error; else for (const b of e.message?.content ?? []) if (b.type === "text") text += b.text ?? ""; }
    else if (e.type === "result") end = e;
  } });
  if (end?.usage) { const u = end.usage; h.usage({ input: u.input_tokens, cacheRead: u.cache_read_input_tokens, cacheWrite: u.cache_creation_input_tokens, output: u.output_tokens, searches: 0 }); }
  if (refused) return done("refusal"); if (failed === "max_output_tokens") return done("length"); if (failed) throw new ProviderError(CODES[failed] ?? "provider");
  if (!end) throw new ProviderError("network"); if (end.subtype === "error_max_structured_output_retries") return done("schema"); if (end.is_error) throw new ProviderError("provider");
  return done("end");
} };
