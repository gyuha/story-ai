# P1 기술 확인

기술 선택을 검증하는 시험용 앱이다. 제품 코드가 아니며 P1 구현을 시작하면 지워도 된다.

```
npm install && npx playwright install chromium-headless-shell firefox webkit
npm run build
node test/search.mjs   # 한국어 검색
node test/auth.mjs     # 초대 전용 가입, 패스키
node test/ime.mjs      # 한글 조합(Chromium에서 재현)
node test/recover.mjs  # 서버 종료 뒤 재연결, 약 1분
node test/stream.mjs   # 200초 작업, 약 4분
```

직접 입력해 보기: `node setup.mjs && npm start` 후 http://localhost:4310
