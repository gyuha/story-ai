<!-- forge-slug: research-ops -->
<!-- task: 8 -->
<!-- tdd: off -->
<!-- part: 7/8 -->
# 자료 조사와 운영 화면 자료

## 목표 / 비목표
- 목표: 웹 조사, 자료함, 자료 질의, 상태 확인(F-RES-1~3, F-OPS-4).
- 비목표: 실제 웹 검색 품질 평가

## 기준
- 용어: 없음
- 관련 ADR: 없음
- 확정된 결정: docs/01-requirements.md의 완료 기준, docs/07-screens.md의 화면 구조
- 완료 정의(DoD): `node --test tests/unit/research.test.ts tests/unit/isolation.test.ts`가 exit 0. 작성 시점에는 앱이 없어 실패한다.

## 작업 조각
- [ ] S1. 조사와 자료함 — 완료 기준: research 시험 통과
- [ ] S2. 전체 API 격리 — 완료 기준: isolation 시험이 모든 경로를 통과 (depends: S1)
