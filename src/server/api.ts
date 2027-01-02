import "./routes/accounts.ts";
import "./routes/works.ts";
import "./routes/files.ts";
import "./routes/bible.ts";
import "./routes/ai.ts";
import "./routes/llm.ts";
import "./routes/images.ts";
import "./routes/research.ts";
import { authHandler, readUser } from "./auth.ts";
import { dispatch } from "./http.ts";

export const handle = (req: Request) =>
  new URL(req.url).pathname.startsWith("/api/auth/") ? authHandler(req) : dispatch(req, readUser);
