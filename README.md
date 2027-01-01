# story-ai

AI의 도움을 받아 웹소설을 쓰는 비공개 작업실이다. 소유자와 초대받은 지인만 쓴다. 기획은 [docs](docs/README.md)에 있다.

필요한 것: Node 24 이상. 집 서버에 올릴 때는 Docker.

## 내 컴퓨터에서 써 보기

```sh
npm ci
npm run setup                       # 비밀 값과 DB를 만든다
node scripts/owner.ts setup 50      # 소유자 등록 주소(월 AI 한도 50달러)
npm run build
npm start                           # 웹 http://localhost:4400
npm run worker                      # 다른 터미널에서. AI 작업과 백업을 맡는다
```

[Task](https://taskfile.dev)가 있으면 `task setup`, `task owner`, `task start`로 같은 일을 한다. 전체 목록은 `task`.

소유자 등록 주소는 패스키를 쓸 브라우저에서 연다. 키가 없어도 AI를 뺀 기능은 모두 동작한다. AI 화면만 살펴보려면 웹과 작업자를 모두 `AI_FAKE=1 AI_FAKE_OK=1`로 켠다. 정해진 가짜 답이 나오고 비용은 들지 않는다. 가짜 비용 기록이 남으므로 `DATA_DIR`을 다른 폴더로 지정해서 쓴다.

## AI 연결

`secrets` 폴더에 키 하나당 파일 하나를 만들고 작업자를 다시 시작한다. 쓸 제공사만 넣으면 된다.

| 파일 이름 | 제공사 |
|---|---|
| `ANTHROPIC_API_KEY` | Claude. 기본 모델이 여기에 있다 |
| `OPENAI_API_KEY` | OpenAI |
| `GEMINI_API_KEY` | Gemini. 이미지 기본 모델이 여기에 있다 |
| `OPENROUTER_API_KEY` | OpenRouter. 키 하나로 여러 회사의 모델을 쓰는 중계 서비스 |

- **Gemini는 결제를 연결한 프로젝트의 키만 쓴다.** 무료 사용분으로 보낸 글은 Google이 제품 개선에 쓰고 사람이 볼 수 있다([약관](https://aistudio.google.com/docs/terms), 2027-01-01 확인).
- **OpenRouter만 쓴다면 기본 모델부터 바꾼다.** 처음 기본값은 Claude와 Gemini에 직접 연결하는 모델이다. "사용량과 초대" 화면의 AI 모델에서 이름에 (OpenRouter)가 붙은 것으로 고른다. 목록에 없는 모델은 [openrouter.ai/models](https://openrouter.ai/models)의 ID로 추가한다.
- OpenRouter로 보낸 글은 OpenRouter와 모델을 돌리는 회사, 두 곳을 거친다. 앱은 글을 학습에 쓰는 서버를 제외하도록 요청하지만, 잠시 보관하는 서버까지 막지는 않는다.
- 각 제공사 콘솔에도 월 지출 한도를 건다. 앱의 한도 계산이 틀려도 막아 주는 마지막 장치다.

## 집 서버에 올리기

1. Cloudflare에서 터널을 만들고, 공개 주소의 연결 대상을 `http://web:4400`으로 정한다.
2. `cp .env.example .env` 후 도메인과 터널 토큰을 적는다. 포트는 열지 않는다.
3. 처음 한 번 비밀 값과 DB를 만든다.
   ```sh
   mkdir -p secrets
   docker compose build
   docker compose run --rm -v ./secrets:/secrets migrate node scripts/setup.ts
   ```
4. `secrets`에 AI 키 파일을 넣고 시작한다.
   ```sh
   docker compose up -d
   docker compose exec web node scripts/owner.ts setup 50
   ```
5. 출력된 주소를 열어 소유자 패스키를 등록한다. 지인은 화면의 "사용량과 초대"에서 초대한다.

컨테이너는 사용자 번호 1000으로 실행된다. Linux에서 본인 번호가 다르면 `secrets` 폴더를 1000번이 읽을 수 있게 한다. DB는 Docker 볼륨 `data`에 둔다. Mac 폴더를 직접 연결하면 DB가 손상될 수 있다.

```
터널 만들기 → .env → 비밀 값·DB 준비 → AI 키 → 시작 → 소유자 등록 → 초대
```

### 새 버전 적용

`docker compose build && docker compose up -d`. DB 구조가 바뀌면 바꾸기 전에 사본을 만들고, 실패하면 되돌린다.

## Docker 없이 운영 Mac에 올리기

pm2와 Caddy가 이미 도는 Mac에 다른 앱과 함께 올리는 방법이다. 웹은 `127.0.0.1:4400`에서만 받고, 바깥 연결과 인증서는 Caddy가 맡는다. 데이터와 비밀 값은 서버의 `~/workspace/story-ai-production`에 있고 배포해도 바뀌지 않는다.

1. 프로젝트 폴더에 `.env.deploy`를 만든다. Git에는 올라가지 않는다.
   ```sh
   DEPLOY_SSH_HOST=서버의-ssh-별칭
   DEPLOY_ORIGIN=https://write.example.com
   DEPLOY_NODE_DIR=서버-홈에서-본/node-24/bin
   ```
2. `deploy/site.caddy`의 도메인을 바꿔 서버의 Caddy 설정에 넣고, `caddy validate` 후 `caddy reload`한다.
3. 커밋한 뒤 `task release`. 새 버전도 같은 명령으로 올린다.
4. 처음 한 번 `task release:owner`로 소유자 등록 주소를 받는다. AI 키 파일은 서버의 `secrets` 폴더에 넣는다.

빌드가 실패하면 켜져 있는 앱은 그대로다. 새 버전이 응답하지 않으면 이전 버전으로 되돌리지만, DB 구조는 되돌리지 않는다. 바꾸기 전 사본은 `data/backup`에 있다.

```
커밋 확인 → 서버로 전송 → 빌드 → DB 준비 → 전환 → 접속 확인 → 이전 버전 정리
                            ↓ 실패                  ↓ 실패
                       기존 앱 유지            이전 버전으로 복귀
```

## 백업과 복원

작업자가 매일 DB 사본을 만들고 검사한다. 하지만 같은 디스크에 있으므로 **외부 저장소를 연결해야 백업이 완성된다.**

| 방법 | 설정 | 지키는 것 |
|---|---|---|
| restic, 매시간 | `secrets`에 `RESTIC_REPOSITORY`, `RESTIC_PASSWORD`, S3라면 `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` | DB 사본과 이미지를 암호화해 보관 |
| Litestream, 1초마다 | `.env`의 `LITESTREAM_*`, `COMPOSE_PROFILES`에 `replica` 추가 | 마지막 순간의 원고까지 |

restic 저장소는 처음에 한 번 `restic init`으로 만든다. `RESTIC_PASSWORD`와 `AUTH_SECRET`은 서버가 아닌 곳에도 적어 둔다. 암호를 잃으면 백업을 열 수 없다. 백업 상태는 "사용량과 초대" 화면에 나온다.

복원은 빈 폴더에만 한다. 기존 DB를 덮어쓰지 않는다.

```sh
restic restore latest --target /tmp/back
DATA_DIR=빈폴더 node scripts/restore.ts <꺼낸 폴더의 day-날짜.db> <꺼낸 폴더의 files>
```

## 소유자를 비밀번호로 쓰기

패스키 대신 이메일과 비밀번호를 쓰려면 서버에서 `node scripts/owner.ts password`를 실행한다(Docker는 `docker compose exec web` 뒤에 붙인다). 소유자가 없으면 만들고, 있으면 이메일과 비밀번호를 바꾼 뒤 기존 로그인을 모두 끊는다. 패스키는 그대로 둔다. 공개 도메인에서는 패스키가 더 안전하다. 비밀번호를 쓴다면 암호 관리자가 만든 긴 것을 쓴다.

## 로그인할 수 없을 때

소유자는 서버에서 `node scripts/owner.ts recover`로 새 등록 주소를 받는다. 지인의 복구 주소는 소유자가 화면에서 만든다. 이전 패스키, 비밀번호, 로그인은 모두 지워진다.

## 시험

| 명령 | 확인하는 것 |
|---|---|
| `npm run typecheck` | 형식 |
| `npm test` | 서버와 작업자. 권한 격리, 비용 한도, 강제 종료 후 보존 |
| `npm run test:e2e` | 실제 브라우저, 웹 서버, 작업자로 전체 흐름과 접근성 |
| `npm run test:perf` | 2만 자 회차의 입력과 저장 속도 |
| `npm run test:epub` | EPUBCheck. `.tools`에 EPUBCheck가 필요하다 |
| `npm run test:ops` | restic과 Litestream 복원. `.tools`에 두 프로그램이 필요하다 |

브라우저 시험 전에 `npx playwright install chromium`을 한 번 실행한다. 모든 시험은 가짜 AI를 쓰므로 비용이 들지 않는다.
