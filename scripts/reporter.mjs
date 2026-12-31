// 시험 결과를 한 줄에 하나씩 남긴다. 기능 확인 스크립트가 이 파일을 읽는다.
export default async function* (source) {
  for await (const e of source)
    if ((e.type === "test:pass" || e.type === "test:fail") && e.data.details?.type !== "suite")
      yield JSON.stringify({ name: e.data.name, ok: e.type === "test:pass", skip: !!(e.data.skip ?? e.data.todo), file: e.data.file }) + "\n";
}
