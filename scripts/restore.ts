// 사용: DATA_DIR=빈폴더 node scripts/restore.ts <DB 사본> [이미지·첨부 폴더]
import { restore } from "../src/server/backup.ts";
const [file, files] = process.argv.slice(2);
if (!file) { console.error("사용: DATA_DIR=빈폴더 node scripts/restore.ts <DB 사본> [이미지·첨부 폴더]"); process.exit(1); }
try {
  const r = await restore(file, files);
  console.log(`복원 완료: 작품 ${r.works}개, 회차 ${r.episodes}개`);
  if (r.missing.length) console.log(`찾지 못한 파일 ${r.missing.length}개:\n${r.missing.join("\n")}`);
} catch (e) { console.error((e as Error).message); process.exit(1); }
