# LOOP — 기획 문서의 55개 기능을 실제로 동작하는 웹 앱으로 구현
started: 2027-01-01
replan-round: 0
replan-cap: 3
budget-tokens: none
budget-spent: 0 · since: 2026-12-31T18:09:42Z
wall: none

## 가정 (사용자가 자는 동안 정한 기본값)
- 브랜치 feat/app에서만 작업하고 로컬 커밋만 한다. 푸시, 배포, 외부 전송, 유료 호출은 하지 않는다.
- AI 제공사 키가 없으므로 기능은 시험용 제공사로 확인하고, 실제 SDK 연결 코드는 가짜 HTTP 서버로 요청 형식만 확인한다.
- 제외: 실제 AI 품질 평가(본인 원고 필요), 실제 Cloudflare 터널·도메인, 외부 저장소로의 실제 백업, 실제 10화 집필, 세 달 사용 기록 검토. 사람이나 외부 계정이 필요하다.

## Stop-condition checks (ALL must pass)
- [ ] C1. `npm run typecheck && npm run build` → exit 0
- [ ] C2. `npm test` → exit 0, 건너뛴 시험 0개. 마이그레이션, 전체 API 격리(404), 비용 동시 예약, 미래 설정 차단, 강제 종료 후 원고 보존, 빈 폴더 복원을 포함
- [ ] C3. `npm run test:e2e` → exit 0, 건너뛴 시험 0개. 실제 브라우저·웹 서버·작업자로 가입부터 DOCX 내보내기, 충돌, 새로고침, 이미지, 조사, 접근성까지
- [ ] C4. `node .forge/checks/check-features.mjs` → 55개 기능 ID마다 통과한 시험이 1개 이상(시험 실행 결과 파일로 판정)
- [ ] C5. `for c in trace schema mermaid links; do node .forge/checks/check-docs.mjs $c; done` → 모두 exit 0
- [ ] C6. `npm run test:epub` → 앱이 만든 EPUB이 EPUBCheck 오류 0건
- [ ] C7. `npm run test:perf` → 2만 자 회차 입력 p95 50ms 이내, AI 작업 중 저장 p95 300ms 이내

## Check progress (updated after EVERY stop-condition run)
- C1: 아직 실행 안 함
- C2: 아직 실행 안 함
- C3: 아직 실행 안 함
- C4: 아직 실행 안 함
- C5: 아직 실행 안 함
- C6: 아직 실행 안 함
- C7: 아직 실행 안 함

## Authorized replan scope
- 실패한 위 확인 항목으로 직접 추적되는 수정만
- always-halt action classes: prod data mutation/deletion · deploy/release/publish · outbound external comms · irreversible VCS/file destruction · financial/payment · secret/permission change · privacy-data exposure

## Tasks
- app-skeleton-accounts
- manuscript-core
- backup-export
- bible-plot-search
- ai-foundation-writing
- images
- research-ops
- app-ui-e2e
