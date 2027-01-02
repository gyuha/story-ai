import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { APP_ORIGIN } from "../../../server/secrets.ts";
import { Connected } from "../../../ui/llm.tsx";

/** ChatGPT 로그인은 127.0.0.1로 돌아온다. 로그인 쿠키는 앱 주소에만 있으므로 그 주소로 옮겨 마무리한다. */
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const all = await searchParams, q = Object.fromEntries(["state", "code", "client_id", "error"].flatMap((k) => (typeof all[k] === "string" ? [[k, all[k]]] : []))) as Record<string, string>;
  if ((await headers()).get("host") !== new URL(APP_ORIGIN).host) redirect(`${APP_ORIGIN}/ai/connected?${new URLSearchParams(q)}`);
  return <Connected state={q.state ?? ""} code={q.code} clientId={q.client_id} error={q.error} />;
}
