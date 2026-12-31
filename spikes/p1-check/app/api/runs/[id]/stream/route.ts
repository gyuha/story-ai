import { db } from "../../../../../lib/db";
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const q = new URL(req.url).searchParams, beat = q.get("beat") !== "0";
  let at = Number(req.headers.get("last-event-id") ?? q.get("from") ?? 0), last = Date.now(), timer: ReturnType<typeof setInterval>;
  const enc = new TextEncoder(), get = db.prepare("SELECT output_text, status FROM ai_runs WHERE id=?");
  const body = new ReadableStream({
    start(c) {
      const send = (s: string) => { c.enqueue(enc.encode(s)); last = Date.now(); };
      send("retry: 1000\n\n");
      const tick = () => {
        const r = get.get(id) as { output_text: string; status: string };
        if (r.output_text.length > at) {
          const part = r.output_text.slice(at); at = r.output_text.length;
          send(`id: ${at}\ndata: ${JSON.stringify(part)}\n\n`);
        }
        if (r.status !== "queued" && r.status !== "running") { send(`event: done\ndata: ${r.status}\n\n`); clearInterval(timer); c.close(); return; }
        if (beat && Date.now() - last > 15000) send("event: beat\ndata: 1\n\n");
      };
      timer = setInterval(tick, 500);
      req.signal.addEventListener("abort", () => { clearInterval(timer); try { c.close(); } catch {} });
    },
    cancel() { clearInterval(timer); },
  });
  return new Response(body, { headers: { "content-type": "text/event-stream", "cache-control": "no-cache, no-transform", "x-accel-buffering": "no" } });
}
