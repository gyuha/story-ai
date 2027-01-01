<!-- forge-slug: manuscript-core -->
<!-- task: 3 -->
<!-- tdd: off -->
<!-- part: 2/8 -->
# 작품과 원고

## 목표 / 비목표
- 목표: 작품·권·회차, 저장, 이력, 충돌, 찾기·바꾸기, 메모의 서버 기능(F-WORK-1~4, F-EDIT-1~6).
- 비목표: AI

## 기준
- 용어: 없음
- 관련 ADR: 없음
- 확정된 결정: docs/01-requirements.md의 완료 기준, docs/07-screens.md의 화면 구조
- 완료 정의(DoD): `node --test tests/unit/manuscript.test.ts tests/unit/durability.test.ts`가 exit 0. 작성 시점에는 앱이 없어 실패한다.

## 작업 조각
- [x] S1. 작품과 회차 API — 완료 기준: manuscript 시험 통과
- [x] S2. 강제 종료 뒤 원고 보존 — 완료 기준: durability 시험 통과 (depends: S1)
