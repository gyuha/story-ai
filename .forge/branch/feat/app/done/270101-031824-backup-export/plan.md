<!-- forge-slug: backup-export -->
<!-- task: 4 -->
<!-- tdd: off -->
<!-- part: 3/8 -->
# 백업, 내보내기, 가져오기

## 목표 / 비목표
- 목표: 백업·복원 명령과 TXT·DOCX·EPUB 내보내기, TXT·DOCX 가져오기(F-OPS-2, F-OUT-1~3).
- 비목표: 외부 저장소 계정 설정

## 기준
- 용어: 없음
- 관련 ADR: 없음
- 확정된 결정: docs/01-requirements.md의 완료 기준, docs/07-screens.md의 화면 구조
- 완료 정의(DoD): `node --test tests/unit/backup.test.ts tests/unit/export.test.ts`와 `npm run test:epub`이 exit 0. 작성 시점에는 앱이 없어 실패한다.

## 작업 조각
- [x] S1. 백업과 복원 — 완료 기준: 빈 폴더 복원 시험 통과
- [x] S2. 내보내기와 가져오기 — 완료 기준: export 시험과 EPUBCheck 통과
