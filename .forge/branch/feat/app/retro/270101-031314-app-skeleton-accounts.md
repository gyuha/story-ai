<!-- auto-retro: fg-loop -->
# 회고(자동) — 앱 뼈대, 마이그레이션, 계정

- 상태: 미검토(자동 회고)

- S1 마이그레이션 — ⚠ Drizzle Kit 대신 번호 붙은 SQL 적용 스크립트 사용
- S2 계정과 관리 API — ✅ 계획대로
## Rulings
- Drizzle Kit은 `STRICT` 표를 표현하지 못한다(패키지에서 STRICT 검색 0건). 문서 스키마가 STRICT, FTS5, 트리거를 쓰므로 직접 쓴 SQL만으로 통일하고 Drizzle 자체를 뺐다. 사용자가 되돌리려면 `src/server/db.ts`의 migrate만 바꾸면 된다.
- 소유자 기본 월 한도 $50, 전체 $100. 관리 화면에서 바꾼다.
