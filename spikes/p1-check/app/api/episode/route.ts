import { db } from "../../../lib/db";
export async function GET() {
  return Response.json(db.prepare("SELECT version, content_json FROM episodes WHERE id='edit'").get());
}
export async function PUT(req: Request) {
  const b = await req.json();
  const r = db.prepare("UPDATE episodes SET content_json=?, content_text=?, version=version+1, updated_at=? WHERE id='edit' AND version=? RETURNING version")
    .get(JSON.stringify(b.json), String(b.text).normalize("NFC"), Date.now(), b.version);
  return r ? Response.json(r) : Response.json({ message: "충돌" }, { status: 409 });
}
