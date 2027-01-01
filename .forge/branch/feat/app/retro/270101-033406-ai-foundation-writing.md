<!-- auto-retro: fg-loop -->
# 회고(자동) — AI 기반과 집필

- 상태: 미검토(자동 회고)

- S1 작업자(`src/worker/`), 예약, SSE 이어 받기. S2 `src/server/ai/providers/`. S3 `src/server/ai/{tasks,context,proposals,tools}.ts`
## Rulings
- 제공사 연결은 실제 SDK와 로컬 가짜 HTTP 서버로 확인했다. 실제 제공사는 키가 없어 호출하지 않았다.
- Google은 새 Interactions API를 권하지만 `generateContent`도 계속 지원한다고 밝혀 그것을 썼다.
- 웹 조사는 검색 결과 분량을 미리 알 수 없어 검색 한 번에 1만 5천 토큰으로 예약한다.
