<!-- forge-slug: webnovel-platform-planning-docs -->
<!-- task: 1 -->
<!-- tdd: off -->
# 웹소설 집필 플랫폼 기획 문서

## 목표 / 비목표
- 목표: 화면 설계와 구현을 시작할 수 있는 기획 문서 7개를 `docs/`에 만든다.
- 비목표: 화면 배치·와이어프레임, 애플리케이션 코드, 배포, 커밋.

## 기준
- 용어: 없음
- 관련 ADR: 없음
- 확정된 결정: 기획 문서까지만 / 소유자 + 초대 지인 / Claude·OpenAI·Gemini 직접 연결 / 집 서버·Mac + 터널 / SQLite
- 완료 정의(DoD): `node .forge/checks/check-docs.mjs`의 trace, schema, mermaid, links가 모두 exit 0. 작성 시점에는 문서가 없어 모두 실패한다.

## 작업 조각
- [x] S1. 요구사항과 전체 사용 흐름 — 완료 기준: trace 통과
- [x] S2. 데이터 모델 — 완료 기준: schema 통과
- [x] S3. AI 설계, 구조·보안 — 완료 기준: mermaid 통과 (depends: S1)
- [x] S4. 로드맵과 문서 안내 — 완료 기준: links 통과 (depends: S1, S2, S3)
