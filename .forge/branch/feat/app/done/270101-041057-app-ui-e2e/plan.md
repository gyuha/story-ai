<!-- forge-slug: app-ui-e2e -->
<!-- task: 9 -->
<!-- tdd: off -->
<!-- part: 8/8 -->
# 화면과 종단 간 시험, 배포 구성, 문서

## 목표 / 비목표
- 목표: 확정한 화면을 실제 기능에 연결하고 브라우저 시험, 성능 시험, Docker 구성, 문서를 마친다.
- 비목표: 실제 배포

## 기준
- 용어: 없음
- 관련 ADR: 없음
- 확정된 결정: docs/01-requirements.md의 완료 기준, docs/07-screens.md의 화면 구조
- 완료 정의(DoD): loop.md의 C1~C7이 모두 exit 0. 작성 시점에는 앱이 없어 실패한다.

## 작업 조각
- [x] S1. 화면 — 완료 기준: npm run build 통과
- [x] S2. 브라우저·성능 시험 — 완료 기준: test:e2e와 test:perf 통과 (depends: S1)
- [x] S3. 배포 구성과 문서 — 완료 기준: check-docs 네 가지 통과 (depends: S2)
