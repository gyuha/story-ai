<!-- forge-slug: bible-plot-search -->
<!-- task: 5 -->
<!-- tdd: off -->
<!-- part: 4/8 -->
# 설정집, 플롯, 검색

## 목표 / 비목표
- 목표: 설정·사실·관계·모습·연표·복선·플롯·이름 찾기·검색의 서버 기능(F-BIBLE-1~9, F-WORK-5).
- 비목표: AI

## 기준
- 용어: 없음
- 관련 ADR: 없음
- 확정된 결정: docs/01-requirements.md의 완료 기준, docs/07-screens.md의 화면 구조
- 완료 정의(DoD): `node --test tests/unit/bible.test.ts`가 exit 0. 작성 시점에는 앱이 없어 실패한다.

## 작업 조각
- [ ] S1. 설정집과 변경 이력 — 완료 기준: bible 시험 통과
- [ ] S2. 검색과 이름 찾기 — 완료 기준: 두 글자 검색과 이름 규칙 시험 통과 (depends: S1)
