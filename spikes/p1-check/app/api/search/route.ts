import { db } from "../../../lib/db";
import { search } from "../../../lib/search.mjs";
export const GET = async (req: Request) => Response.json(search(db, "w1", new URL(req.url).searchParams.get("q") ?? ""));
