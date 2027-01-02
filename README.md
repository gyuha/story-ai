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

AI를 연결하는 방법은 세 가지이고 함께 써도 된다.

| 방법 | 넣는 곳 | 쓰는 사람 | 비용 |
|---|---|---|---|
| 내 키 | 화면의 "내 AI" | 등록한 사람만 | 그 사람의 제공사 계정. 앱의 월 한도에 넣지 않는다 |
| 내 구독 | 화면의 "내 AI" | 로그인한 사람만. Claude Code는 소유자만 | ChatGPT나 Claude 구독의 사용량. 앱의 월 한도에 넣지 않는다 |
| 서버 키 | `secrets` 폴더 | 초대한 사람 모두 | 소유자의 제공사 계정. 월 한도를 적용한다 |

### 내 키

작품 목록 위의 "내 AI"에서 제공사를 고르고 키를 넣는다. 작업자가 키를 확인하고 모델 목록을 받아 오면 쓸 모델을 켜고 작업별 기본 모델을 고른다. Claude, OpenAI, Gemini, OpenRouter, xAI, Mistral, DeepSeek, Groq와 OpenAI 호환 서버(Ollama, LM Studio 등)를 연결할 수 있다.

- 키를 잠그는 비밀 값 `AI_KEY_SECRET`은 작업자가 시작할 때 없으면 만든다. Docker의 작업자는 `secrets` 폴더를 읽기만 하므로 `setup.ts`로 만들어야 한다.
- 이 기능이 생기기 전에 설치했다면 `npm run migrate`로 DB를 바꾼 뒤 웹과 작업자를 다시 시작한다.
- 컴퓨터 안의 서버(`http://localhost:11434/v1` 등)는 소유자만 연결할 수 있다. Docker에서는 `localhost`가 컨테이너 자신이다. Docker Desktop이라면 `http://host.docker.internal:11434/v1`로 적는다.
- 자료 조사는 Claude, OpenAI, Gemini, OpenRouter만, 이미지는 OpenAI, Gemini, OpenRouter만 된다.

```
제공사 선택 → 키 입력 → 작업자가 확인 → 모델 켜기 → 작업별 기본 모델 선택
                            ↓ 거부됨
                      이유 표시, 키 바꾸기
```

### 내 구독

구독을 다른 앱에서 쓰게 해 주는지는 회사마다 다르다. 아래는 2027-01-02에 각 회사의 문서에서 확인했다.

| 구독 | 방법 |
|---|---|
| ChatGPT | "내 AI"에서 "ChatGPT로 계속하기"를 눌러 로그인한다. 이 앱을 본인 컴퓨터에서 `localhost`로 열었을 때만 된다 |
| Claude (소유자) | 서버에 설치한 Claude Code에 로그인해 두고 "내 AI"에서 연결한다. 아래 [서버의 Claude Code](#서버의-claude-code)를 본다 |
| Claude Max, Ultra, Team (초대한 사람) | 다른 앱의 구독 로그인은 [금지돼 있다](https://code.claude.com/docs/en/legal-and-compliance). 대신 요금제에 든 [월 API 크레딧](https://support.claude.com/en/articles/17154008-monthly-api-credits-for-max-ultra-and-team-plans)을 Console 조직에 연결하고 그 조직의 키를 넣는다 |
| Claude Pro (초대한 사람) | 크레딧이 없다. API 요금을 따로 내는 키만 된다 |
| Gemini, Grok | 다른 앱에서 쓸 수 없다. API 키만 된다 |

- OpenAI는 이 로그인을 [로컬 앱과 오픈소스 앱](https://developers.openai.com/siwc/token-sharing-open-source)에만 열어 두고, 공개 주소로 올린 앱에는 신청을 받는다. 그래서 `APP_ORIGIN`이 `localhost`가 아니면 버튼이 나오지 않는다.
- 이 앱이 쓸 수 있는 양은 [ChatGPT 설정의 사용량](https://chatgpt.com/settings/usage)에서 정한다. 그림은 만들 수 없다.

```
ChatGPT로 계속하기 → OpenAI에서 로그인·허용 → 앱으로 돌아옴 → 작업자가 확인 → 모델 선택
                              ↓ 허용하지 않음
                          연결하지 않고 안내
```

### 서버의 Claude Code

작업자가 같은 컴퓨터에 설치된 `claude`를 실행해 소유자의 Claude 구독으로 글을 쓴다. 앱은 로그인 정보를 읽거나 저장하지 않는다. 소유자 한 사람의 구독이므로 초대한 사람에게는 보이지 않고, 작업자도 소유자의 작업인지 한 번 더 확인한다.

1. 작업자를 돌리는 컴퓨터에 그 계정으로 접속한다. 운영 Mac이라면 SSH로 들어간다.
2. `claude`를 실행해 `/login`으로 로그인하고 끝낸다. `claude auth status`에 `"loggedIn": true`가 나오면 된다.
3. 앱의 "내 AI"에서 "Claude Code 연결"을 누르고 작업별 기본 모델을 고른다.

- 초안, 이어쓰기, 다듬기, 아이디어, 검토, 회차 정리, 이미지 비교에 쓸 수 있다. 대화, 자료 조사, 이미지 만들기는 다른 연결이 필요하다.
- 회사(Team, Enterprise) 계정으로 로그인하면 관리자가 정한 지침이 글에 섞일 수 있다. 개인 계정이 낫다.
- 서버에 `ANTHROPIC_API_KEY`가 있어도 `claude`에는 넘기지 않는다. 그래서 API 요금이 아니라 구독 사용량으로 나간다.
- Docker 이미지에는 `claude`가 없어 쓸 수 없다.

```
서버에서 claude 로그인 → 내 AI에서 연결 → 작업자가 로그인 확인 → 모델 선택
                                              ↓ 설치나 로그인이 안 됨
                                          이유와 할 일 표시
```

### 서버 키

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

`docker compose build && docker compose up -d`. "내 AI"가 없던 버전에서 올릴 때는 그 사이에 위 3번의 `setup.ts` 명령을 한 번 실행한다. DB 구조가 바뀌면 바꾸기 전에 사본을 만들고, 실패하면 되돌린다.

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

restic 저장소는 처음에 한 번 `restic init`으로 만든다. `RESTIC_PASSWORD`, `AUTH_SECRET`, `AI_KEY_SECRET`은 서버가 아닌 곳에도 적어 둔다. 암호를 잃으면 백업을 열 수 없고, `AI_KEY_SECRET`을 잃으면 각자 "내 AI"의 키를 다시 넣어야 한다. 백업 상태는 "사용량과 초대" 화면에 나온다.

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
