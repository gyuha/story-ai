import Editor from "./editor";
export const dynamic = "force-dynamic";
export default async function Page({ searchParams }: { searchParams: Promise<{ deco?: string }> }) {
  return <Editor deco={(await searchParams).deco ?? "safe"} />;
}
