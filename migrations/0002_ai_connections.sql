-- 사용자가 자기 키로 연결한 AI 제공사. key_sealed는 작업자만 열 수 있게 암호화한 값이다.
-- models_json은 제공사가 알려 준 모델과 사용자가 켠 것(on), 직접 더한 것(manual)이다.
CREATE TABLE ai_connections (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  name TEXT NOT NULL,
  base_url TEXT,
  key_sealed TEXT,
  key_hint TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'checking' CHECK (status IN ('checking','ok','failed')),
  error_code TEXT,
  models_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(models_json)),
  checked_at INTEGER,
  created_at INTEGER NOT NULL
) STRICT;
CREATE INDEX connections_user ON ai_connections(user_id, created_at);

-- 작업별 기본 모델과, 서버가 제공하는 모델 가운데 끈 것.
CREATE TABLE ai_prefs (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  defaults_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(defaults_json)),
  off_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(off_json))
) STRICT;

-- 값이 있으면 사용자의 키로 돌린 작업이라 월 한도에 넣지 않는다. 연결을 끊어도 기록은 남아야 해서 외래 키를 걸지 않는다.
ALTER TABLE ai_runs ADD COLUMN connection_id TEXT;
