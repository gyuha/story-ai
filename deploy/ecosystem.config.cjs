// 운영 Mac의 pm2 설정. 값은 server.sh가 환경 변수로 넘긴다. 비밀 값은 여기 적지 않고 secrets 폴더에 둔다.
const { STORY_HOME: home, STORY_NODE: interpreter, STORY_ORIGIN } = process.env;
const common = { cwd: `${home}/current`, interpreter, env: { NODE_ENV: "production", DATA_DIR: `${home}/data`, SECRETS_DIR: `${home}/secrets`, APP_ORIGIN: STORY_ORIGIN, TRUST_CF_IP: "1" } };
module.exports = { apps: [
  { ...common, name: "story-web", script: "node_modules/next/dist/bin/next", args: "start -H 127.0.0.1 -p 4400" },
  // 하던 AI 작업을 최대 2분 기다린다.
  { ...common, name: "story-worker", script: "src/worker/main.ts", kill_timeout: 120_000 },
] };
