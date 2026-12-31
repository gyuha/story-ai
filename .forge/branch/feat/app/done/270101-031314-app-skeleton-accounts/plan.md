<!-- forge-slug: app-skeleton-accounts -->
<!-- task: 2 -->
<!-- tdd: off -->
<!-- part: 1/8 -->
# 앱 뼈대, 마이그레이션, 계정

## 목표 / 비목표
- 목표: Next.js 앱과 API 공통 처리, 번호 붙은 SQL 마이그레이션, 초대 전용 계정을 만든다(F-AUTH-1~4, F-OPS-3).
- 비목표: 화면 꾸미기, 원고 기능

## 기준
- 용어: 없음
- 관련 ADR: 없음
- 확정된 결정: docs/01-requirements.md의 완료 기준, docs/07-screens.md의 화면 구조
- 완료 정의(DoD): `npm run typecheck`와 `node --test tests/unit/migrate.test.ts tests/unit/auth.test.ts`가 exit 0. 작성 시점에는 앱이 없어 실패한다.

## 작업 조각
- [x] S1. 마이그레이션 — 완료 기준: 빈 DB 생성, 실패 시 원상 복구 시험 통과
- [x] S2. 계정과 관리 API — 완료 기준: 초대·정지·복구·기기 목록 시험 통과 (depends: S1)
