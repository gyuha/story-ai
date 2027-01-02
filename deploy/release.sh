#!/usr/bin/env bash
# 내 컴퓨터에서 실행한다. 현재 커밋을 운영 Mac으로 보내고, 거기서 빌드해 pm2로 바꿔 켠다. 설정은 .env.deploy에서 읽는다.
set -euo pipefail
cd "$(dirname "$0")/.."
[[ -f .env.deploy ]] || { echo ".env.deploy가 없습니다. README의 'Docker 없이 운영 Mac에 올리기'를 보세요." >&2; exit 2; }
set -a; source .env.deploy; set +a
: "${DEPLOY_SSH_HOST:?}" "${DEPLOY_ORIGIN:?}" "${DEPLOY_NODE_DIR:?}"
# release.sh owner setup 50 | owner password | owner recover: 서버의 소유자 계정을 다룬다.
if [[ ${1:-} == owner ]]; then
  exec ssh -t "$DEPLOY_SSH_HOST" "cd ~/workspace/story-ai-production/current && DATA_DIR=~/workspace/story-ai-production/data SECRETS_DIR=~/workspace/story-ai-production/secrets APP_ORIGIN=$DEPLOY_ORIGIN NODE_ENV=production ~/$DEPLOY_NODE_DIR/node scripts/owner.ts ${*:2}"
fi
app=(src public scripts migrations package.json package-lock.json next.config.ts tsconfig.json)
[[ -z $(git status --porcelain -- "${app[@]}") ]] || { echo "커밋하지 않은 앱 변경이 있습니다. 커밋한 뒤 배포하세요." >&2; git status --short -- "${app[@]}" >&2; exit 2; }
sha=$(git rev-parse HEAD)
echo "배포: ${sha:0:7} → $DEPLOY_ORIGIN"
[[ ${1:-} == --dry-run ]] && exit 0
ssh "$DEPLOY_SSH_HOST" 'mkdir -p ~/workspace/story-ai-production && { [ -d ~/story-ai.git ] || git init --quiet --bare ~/story-ai.git; }'
git push --quiet --force "$DEPLOY_SSH_HOST:story-ai.git" "$sha:refs/heads/release"
scp -q deploy/ecosystem.config.cjs deploy/server.sh "$DEPLOY_SSH_HOST:workspace/story-ai-production/"
ssh "$DEPLOY_SSH_HOST" "bash ~/workspace/story-ai-production/server.sh $sha $DEPLOY_ORIGIN $DEPLOY_NODE_DIR"
