<!-- forge-slug: ai-foundation-writing -->
<!-- task: 6 -->
<!-- tdd: off -->
<!-- part: 5/8 -->
# AI 기반과 집필

## 목표 / 비목표
- 목표: 작업 큐, 한도 예약, 세 제공사 연결, 맥락 구성, 집필·대화·정리·점검(F-OPS-1, F-AI-1~13).
- 비목표: 실제 모델 품질 평가

## 기준
- 용어: 없음
- 관련 ADR: 없음
- 확정된 결정: docs/01-requirements.md의 완료 기준, docs/07-screens.md의 화면 구조
- 완료 정의(DoD): `node --test tests/unit/ai.test.ts tests/unit/providers.test.ts tests/unit/context.test.ts`가 exit 0. 작성 시점에는 앱이 없어 실패한다.

## 작업 조각
- [ ] S1. 작업자, 예약, 이어 받기 — 완료 기준: 동시 예약과 취소 시험 통과
- [ ] S2. 제공사 연결 — 완료 기준: 가짜 HTTP 서버로 요청·응답 시험 통과
- [ ] S3. 집필 작업과 제안 — 완료 기준: ai 시험 통과 (depends: S1)
