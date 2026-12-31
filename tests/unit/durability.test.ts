import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { open } from "../../src/server/db.ts";

test("F-EDIT-1 저장을 확인한 원고는 프로세스를 강제 종료해도 남는다(10회)", async () => {
  await Promise.all(Array.from({ length: 10 }, async (_, i) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "story-kill-")), data = path.join(dir, "data");
    const p = spawn("node", ["tests/unit/durability.child.ts"], { env: { ...process.env, DATA_DIR: data }, stdio: ["ignore", "pipe", "inherit"] });
    let acked = 0, buf = "";
    await new Promise<void>((done) => {
      p.stdout.on("data", (d) => { buf += d; const l = buf.split("\n"); buf = l.pop()!; if (l.length) acked = Number(l.at(-1)); if (acked > 5 + i * 3) p.kill("SIGKILL"); });
      p.on("close", () => done());
    });
    const d = open(path.join(data, "app.db")), e = d.prepare("SELECT version, content_text AS t FROM episodes").get() as { version: number; t: string };
    assert.ok(acked > 5 && e.version >= acked, `확인 ${acked}, 남은 버전 ${e.version}`); assert.ok(e.t.startsWith(`저장 ${e.version}\n`)); assert.equal(d.pragma("integrity_check", { simple: true }), "ok"); d.close(); fs.rmSync(dir, { recursive: true, force: true });
  }));
});
