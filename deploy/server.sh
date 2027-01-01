#!/usr/bin/env bash
# 운영 Mac에서 release.sh가 실행한다: 커밋 꺼내기 → 빌드 → DB 준비 → 전환 → 확인. 확인에 실패하면 이전 버전으로 되돌린다.
set -euo pipefail
sha=$1; export STORY_ORIGIN=$2 STORY_NODE="$HOME/$3/node" STORY_HOME="$HOME/workspace/story-ai-production"
export PATH="$HOME/$3:/opt/homebrew/bin:/usr/local/bin:$PATH" DATA_DIR="$STORY_HOME/data" SECRETS_DIR="$STORY_HOME/secrets" APP_ORIGIN="$STORY_ORIGIN"
umask 077
cd "$STORY_HOME"; mkdir -p releases data secrets
rel=$STORY_HOME/releases/$sha; previous=$(readlink current || true)

# 여기서 실패하면 켜져 있는 앱은 그대로다.
if [[ $previous != "$rel" ]]; then
  rm -rf "$rel"; mkdir -p "$rel"; git --git-dir "$HOME/story-ai.git" archive "$sha" | tar -x -C "$rel"
  (cd "$rel" && PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 npm ci --no-audit --no-fund && npx next build) || { rm -rf "$rel"; echo "빌드에 실패해 배포하지 않았습니다." >&2; exit 1; }
fi
# 비밀 값이 없으면 만들고, DB 구조가 바뀌면 사본을 만든 뒤 바꾼다.
(cd "$rel" && node scripts/setup.ts)

start() { pm2 startOrReload ecosystem.config.cjs --update-env >/dev/null; }
check() {
  for _ in $(seq 30); do curl -fs -o /dev/null --max-time 5 http://127.0.0.1:4400/login && break; sleep 1; done
  curl -fsS -o /dev/null --retry 10 --retry-delay 3 --retry-all-errors --max-time 20 "$STORY_ORIGIN/login" || return 1
  # 작업자가 계속 죽으면 pm2가 되살리며 번호가 바뀐다.
  local pid; pid=$(pm2 pid story-worker); sleep 5; [[ $pid -gt 0 && $pid == "$(pm2 pid story-worker)" ]]
}
ln -sfn "$rel" current
if ! { start && check; }; then
  echo "확인에 실패했습니다. 로그: pm2 logs story-web, pm2 logs story-worker" >&2
  if [[ -n $previous && $previous != "$rel" ]]; then ln -sfn "$previous" current; start; echo "이전 버전으로 되돌렸습니다. DB는 되돌리지 않았습니다." >&2; fi
  exit 1
fi
pm2 save >/dev/null
# 지금 버전과 직전 버전만 남긴다.
for d in releases/*; do [[ $STORY_HOME/$d == "$rel" || $STORY_HOME/$d == "$previous" ]] || rm -rf "$d"; done
echo "배포했습니다: $STORY_ORIGIN (${sha:0:7})"
