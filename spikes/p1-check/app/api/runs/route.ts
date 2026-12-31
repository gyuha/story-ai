import { db } from "../../../lib/db";
import { randomUUID } from "node:crypto";
export async function POST(req: Request) {
  const id = randomUUID();
  db.prepare("INSERT INTO ai_runs(id,user_id,work_id,task,provider,model,prompt_version,status,input_json,created_at) VALUES(?,'u1','w1','fake','fake','fake','1','queued',?,?)")
    .run(id, JSON.stringify(await req.json()), Date.now());
  return Response.json({ id });
}
