import { external, snapshot } from "../src/server/backup.ts";
console.log(`DB 사본: ${await snapshot()}`);
console.log(await external() ? "외부 백업 완료" : "외부 저장소(RESTIC_REPOSITORY, RESTIC_PASSWORD)가 없어 이 컴퓨터에만 저장했습니다.");
