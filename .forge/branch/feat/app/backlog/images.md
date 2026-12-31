<!-- forge-slug: images -->
<!-- task: 7 -->
<!-- tdd: off -->
<!-- part: 6/8 -->
# 이미지

## 목표 / 비목표
- 목표: 화풍, 외형 기준, 생성, 비교, 부분 수정, 보관함의 서버 기능(F-IMG-1~8).
- 비목표: 실제 그림 품질 평가

## 기준
- 용어: 없음
- 관련 ADR: 없음
- 확정된 결정: docs/01-requirements.md의 완료 기준, docs/07-screens.md의 화면 구조
- 완료 정의(DoD): `node --test tests/unit/images.test.ts`가 exit 0. 작성 시점에는 앱이 없어 실패한다.

## 작업 조각
- [ ] S1. 기준과 생성 — 완료 기준: 회차에 맞는 모습 자동 선택 시험 통과
- [ ] S2. 비교와 옛 기준 표시 — 완료 기준: images 시험 통과 (depends: S1)
