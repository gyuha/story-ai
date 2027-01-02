# 04. 데이터 모델

SQLite 파일 하나에 저장한다. 이미지와 첨부 파일은 디스크에 두고 DB에는 경로와 정보만 둔다. 실제 스키마의 원본은 [`migrations`](../migrations)이고, 아래 SQL은 계정 표를 빼면 그와 같다.

## 관계 개요

모든 집필 데이터는 작품에 속하고 작품은 사용자 한 명에게 속한다. 자식 테이블이 다른 작품의 자료를 가리키지 못하도록 `(work_id, id)` 복합 외래 키를 쓴다. 애플리케이션 버그가 있어도 DB가 막는다.

```mermaid
erDiagram
  users ||--o{ works : 소유
  works ||--o{ volumes : 포함
  volumes ||--o{ episodes : 포함
  episodes ||--o{ episode_revisions : 이력
  works ||--o{ bible_entries : 설정
  bible_entries ||--o{ bible_facts : 사실
  bible_entries ||--o{ bible_revisions : 변경이력
  bible_entries ||--o{ entry_looks : 회차별모습
  episodes ||--o{ consistency_findings : 충돌
  works ||--o{ image_styles : 화풍
  assets ||--o{ asset_inputs : 사용한기준
  works ||--o{ foreshadows : 복선
  works ||--o{ notes : 자료
  works ||--o{ chats : 대화
  chats ||--o{ chat_messages : 메시지
  users ||--o{ ai_runs : 실행
  users ||--o{ ai_connections : 내키연결
  users ||--o| ai_prefs : 내기본모델
  ai_runs ||--o{ proposals : 제안
  works ||--o{ assets : 파일
  assets ||--o{ asset_links : 연결
```

## 규칙

- ID는 UUIDv7 문자열, 시각은 UTC 기준 epoch 밀리초 정수다. 표시할 때만 한국 시간으로 바꾼다.
- 한글은 저장과 검색 전에 NFC로 정규화한다. macOS 파일 이름처럼 자모가 분리된 글(NFD)은 화면에서는 같아 보여도 검색되지 않는다.
- 금액은 100만분의 1달러 정수다. 부동소수점을 쓰지 않는다.
- 연결할 때마다 `foreign_keys=ON`, `journal_mode=WAL`, `synchronous=FULL`, `busy_timeout=5000`을 설정한다. `FULL`은 저장을 확인한 원고가 정전으로 사라지지 않게 하려는 선택이다.
- AI 호출이나 파일 처리를 하는 동안 DB 트랜잭션을 열어 두지 않는다.
- 회차 저장은 `UPDATE … WHERE id=? AND version=?`로 한다. 바뀐 행이 없으면 충돌(F-EDIT-4)이다.
- 사용자는 삭제하지 않고 정지한다. 비용 기록(`ai_runs`)이 사용자를 가리키기 때문이다.
- 스키마는 `migrations` 폴더의 번호 붙은 SQL 파일로만 바꾼다. 적용한 파일은 고치지 않는다. 적용 전에 DB 사본을 만들고, 한 파일은 한 트랜잭션으로 적용한다.
- 작품과 회차의 삭제는 `deleted_at`을 채우고, 30일 뒤 정리 작업이 실제로 지운다.

## 스키마

### 계정

`users`, `passkeys`, `sessions`는 필요한 정보를 보여 주는 설계다. 실제로는 Better Auth의 `users`, `session`, `account`, `passkey`, `verification` 표를 쓰고 `role`, `status`, `monthlyLimitMicros`를 추가 열로 둔다. 추가 열의 기본값은 DB가 아니라 앱에서 채우고, 이메일은 소문자로 바꿔 저장해 대소문자만 다른 중복을 막는다.

```sql
CREATE TABLE users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL COLLATE NOCASE UNIQUE,
  display_name TEXT NOT NULL,
  password_hash TEXT,
  role TEXT NOT NULL CHECK (role IN ('owner','member')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended')),
  monthly_limit_micros INTEGER NOT NULL DEFAULT 0 CHECK (monthly_limit_micros >= 0),
  created_at INTEGER NOT NULL
) STRICT;
CREATE UNIQUE INDEX one_owner ON users(role) WHERE role = 'owner';

CREATE TABLE passkeys (
  credential_id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  public_key BLOB NOT NULL,
  counter INTEGER NOT NULL DEFAULT 0,
  label TEXT,
  created_at INTEGER NOT NULL
) STRICT;

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  user_agent TEXT,
  created_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
) STRICT;
CREATE INDEX sessions_user ON sessions(user_id);

-- 초대와 계정 복구 링크. 원문 토큰은 저장하지 않는다.
CREATE TABLE access_links (
  token_hash TEXT PRIMARY KEY,
  purpose TEXT NOT NULL CHECK (purpose IN ('invite','recovery','owner_setup')),
  user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
  monthly_limit_micros INTEGER,
  expires_at INTEGER NOT NULL,
  used_at INTEGER
) STRICT;

-- 계정별 로그인 시도 횟수. 서버를 다시 시작해도 남는다.
CREATE TABLE login_attempts (
  key TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  reset_at INTEGER NOT NULL
) STRICT;

CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL CHECK (json_valid(value_json)),
  updated_at INTEGER NOT NULL
) STRICT;
```

### 작품과 원고

```sql
CREATE TABLE works (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  synopsis TEXT NOT NULL DEFAULT '',
  profile_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(profile_json)),
  archived_at INTEGER,
  deleted_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
) STRICT;
CREATE INDEX works_owner ON works(owner_id, updated_at DESC);

CREATE TABLE volumes (
  id TEXT PRIMARY KEY,
  work_id TEXT NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  position REAL NOT NULL,
  title TEXT NOT NULL,
  outline TEXT NOT NULL DEFAULT '',
  UNIQUE (work_id, id)
) STRICT;

CREATE TABLE episodes (
  id TEXT PRIMARY KEY,
  work_id TEXT NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  volume_id TEXT NOT NULL,
  position REAL NOT NULL,
  title TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'idea' CHECK (status IN ('idea','drafting','reviewing','done')),
  outline_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(outline_json)),
  content_json TEXT NOT NULL CHECK (json_valid(content_json)),
  content_text TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  summary_version INTEGER,
  version INTEGER NOT NULL DEFAULT 1,
  deleted_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (work_id, id),
  FOREIGN KEY (work_id, volume_id) REFERENCES volumes(work_id, id) ON DELETE CASCADE
) STRICT;
CREATE INDEX episodes_order ON episodes(work_id, volume_id, position);

CREATE TABLE episode_revisions (
  id TEXT PRIMARY KEY,
  episode_id TEXT NOT NULL REFERENCES episodes(id) ON DELETE CASCADE,
  episode_version INTEGER NOT NULL,
  reason TEXT NOT NULL CHECK (reason IN ('interval','manual','before_ai','before_restore','before_replace','conflict')),
  content_json TEXT NOT NULL CHECK (json_valid(content_json)),
  batch_id TEXT,
  created_at INTEGER NOT NULL
) STRICT;
CREATE INDEX revisions_episode ON episode_revisions(episode_id, created_at DESC);
```

`summary_version`이 `version`보다 작으면 요약이 낡은 것이다. 본문 메모(F-EDIT-6)는 `content_json` 안의 표식으로 두고 `content_text`와 내보내기에서는 뺀다.

자동 이력은 편집 중 10분마다 만든다. 최근 7일은 모두, 그 뒤 90일까지는 하루 하나를 남긴다. 직접 만든 이력과 AI 반영·복원·일괄 바꾸기 직전 이력은 자동으로 지우지 않는다.

### 설정집, 복선, 자료

```sql
CREATE TABLE bible_entries (
  id TEXT PRIMARY KEY,
  work_id TEXT NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('character','place','faction','item','term','event','rule')),
  name TEXT NOT NULL,
  aliases_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(aliases_json)),
  description TEXT NOT NULL DEFAULT '',
  appearance TEXT NOT NULL DEFAULT '',
  pinned INTEGER NOT NULL DEFAULT 0 CHECK (pinned IN (0,1)),
  story_order REAL,
  story_date TEXT,
  reveal_episode_id TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (work_id, id),
  FOREIGN KEY (work_id, reveal_episode_id) REFERENCES episodes(work_id, id)
) STRICT;

CREATE TABLE bible_revisions (
  id TEXT PRIMARY KEY,
  work_id TEXT NOT NULL,
  entry_id TEXT NOT NULL,
  entry_version INTEGER NOT NULL,
  snapshot_json TEXT NOT NULL CHECK (json_valid(snapshot_json)),
  note TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  UNIQUE (entry_id, entry_version),
  FOREIGN KEY (work_id, entry_id) REFERENCES bible_entries(work_id, id) ON DELETE CASCADE
) STRICT;

CREATE TABLE bible_facts (
  id TEXT PRIMARY KEY,
  work_id TEXT NOT NULL,
  entry_id TEXT NOT NULL,
  body TEXT NOT NULL,
  from_episode_id TEXT,
  until_episode_id TEXT,
  secret INTEGER NOT NULL DEFAULT 0 CHECK (secret IN (0,1)),
  FOREIGN KEY (work_id, entry_id) REFERENCES bible_entries(work_id, id) ON DELETE CASCADE,
  FOREIGN KEY (work_id, from_episode_id) REFERENCES episodes(work_id, id),
  FOREIGN KEY (work_id, until_episode_id) REFERENCES episodes(work_id, id)
) STRICT;
CREATE INDEX facts_entry ON bible_facts(entry_id);

CREATE TABLE bible_relations (
  id TEXT PRIMARY KEY,
  work_id TEXT NOT NULL,
  from_entry_id TEXT NOT NULL,
  to_entry_id TEXT NOT NULL,
  label TEXT NOT NULL,
  FOREIGN KEY (work_id, from_entry_id) REFERENCES bible_entries(work_id, id) ON DELETE CASCADE,
  FOREIGN KEY (work_id, to_entry_id) REFERENCES bible_entries(work_id, id) ON DELETE CASCADE
) STRICT;

CREATE TABLE consistency_findings (
  id TEXT PRIMARY KEY,
  work_id TEXT NOT NULL,
  episode_id TEXT NOT NULL,
  entry_id TEXT,
  source_episode_id TEXT,
  episode_version INTEGER NOT NULL,
  entry_version INTEGER,
  quote TEXT NOT NULL,
  evidence TEXT NOT NULL,
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','text_fixed','bible_fixed','intended')),
  decision_note TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  CHECK (entry_id IS NOT NULL OR source_episode_id IS NOT NULL),
  FOREIGN KEY (work_id, episode_id) REFERENCES episodes(work_id, id) ON DELETE CASCADE,
  FOREIGN KEY (work_id, entry_id) REFERENCES bible_entries(work_id, id) ON DELETE CASCADE,
  FOREIGN KEY (work_id, source_episode_id) REFERENCES episodes(work_id, id) ON DELETE CASCADE
) STRICT;
CREATE INDEX findings_episode ON consistency_findings(episode_id, status);

CREATE TABLE foreshadows (
  id TEXT PRIMARY KEY,
  work_id TEXT NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'planned' CHECK (status IN ('planned','planted','resolved','dropped')),
  planted_episode_id TEXT,
  due_episode_id TEXT,
  resolved_episode_id TEXT,
  FOREIGN KEY (work_id, planted_episode_id) REFERENCES episodes(work_id, id),
  FOREIGN KEY (work_id, due_episode_id) REFERENCES episodes(work_id, id),
  FOREIGN KEY (work_id, resolved_episode_id) REFERENCES episodes(work_id, id)
) STRICT;

CREATE TABLE notes (
  id TEXT PRIMARY KEY,
  work_id TEXT NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('memo','research','link','file')),
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  tags_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(tags_json)),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (work_id, id)
) STRICT;

CREATE TABLE note_sources (
  id TEXT PRIMARY KEY,
  note_id TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
  url TEXT NOT NULL,
  title TEXT NOT NULL,
  cited_text TEXT NOT NULL DEFAULT '',
  retrieved_at INTEGER NOT NULL
) STRICT;

-- 자료를 회차나 설정에 연결한다.
CREATE TABLE note_links (
  id TEXT PRIMARY KEY,
  work_id TEXT NOT NULL,
  note_id TEXT NOT NULL,
  episode_id TEXT,
  entry_id TEXT,
  CHECK ((episode_id IS NULL) <> (entry_id IS NULL)),
  UNIQUE (note_id, episode_id),
  UNIQUE (note_id, entry_id),
  FOREIGN KEY (work_id, note_id) REFERENCES notes(work_id, id) ON DELETE CASCADE,
  FOREIGN KEY (work_id, episode_id) REFERENCES episodes(work_id, id) ON DELETE CASCADE,
  FOREIGN KEY (work_id, entry_id) REFERENCES bible_entries(work_id, id) ON DELETE CASCADE
) STRICT;

-- 잘못 찾은 이름을 회차별로 제외한다.
CREATE TABLE mention_exclusions (
  work_id TEXT NOT NULL,
  episode_id TEXT NOT NULL,
  entry_id TEXT NOT NULL,
  PRIMARY KEY (episode_id, entry_id),
  FOREIGN KEY (work_id, episode_id) REFERENCES episodes(work_id, id) ON DELETE CASCADE,
  FOREIGN KEY (work_id, entry_id) REFERENCES bible_entries(work_id, id) ON DELETE CASCADE
) STRICT;
```

- 작중 연표는 별도 테이블이 아니라 `kind='event'`인 설정을 `story_order` 순으로 보여 준 것이다. `story_date`에는 "제국력 312년 겨울"처럼 작품의 달력을 글로 적는다. 관련 인물은 `bible_relations`로 잇는다.
- 회차 번호와 작중 시간은 다르다. 회상 장면이 있으므로 연표를 회차 순서로 계산하지 않는다.
- `reveal_episode_id`는 독자에게 공개할 회차다. 그 전에는 AI에게 비밀로 표시한다.
- 설정을 고칠 때 이전 내용과 사실, 관계를 `bible_revisions`에 묶어 저장하고 `version`을 올린다. 사실이나 관계만 고쳐도 같다.
- "의도한 것"으로 처리한 충돌은 원고의 `quote`가 사라지거나 `entry_version`이 달라지면 다시 점검한다.
- 회차 범위의 앞뒤는 ID나 제목이 아니라 권과 회차의 `position`으로 비교한다.

회차를 영구 삭제하기 전에 그 회차를 가리키는 사실, 복선, 공개 회차, 모습의 연결을 먼저 비운다. 그렇지 않으면 외래 키가 삭제를 막는다. 설정의 근거가 조용히 사라지지 않게 하려는 의도된 동작이다. 작품 전체를 지울 때는 함께 삭제된다.

### AI, 이미지, 비용

```sql
CREATE TABLE chats (
  id TEXT PRIMARY KEY,
  work_id TEXT NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
) STRICT;

CREATE TABLE ai_runs (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  work_id TEXT REFERENCES works(id) ON DELETE SET NULL,
  episode_id TEXT,
  task TEXT NOT NULL,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  prompt_version TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('queued','running','succeeded','failed','cancelled')),
  input_json TEXT NOT NULL CHECK (json_valid(input_json)),
  context_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(context_json)),
  output_text TEXT NOT NULL DEFAULT '',
  result_json TEXT CHECK (result_json IS NULL OR json_valid(result_json)),
  usage_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(usage_json)),
  reserved_micros INTEGER NOT NULL DEFAULT 0 CHECK (reserved_micros >= 0),
  cost_micros INTEGER NOT NULL DEFAULT 0 CHECK (cost_micros >= 0),
  error_code TEXT,
  cancel_requested INTEGER NOT NULL DEFAULT 0 CHECK (cancel_requested IN (0,1)),
  heartbeat_at INTEGER,
  created_at INTEGER NOT NULL,
  finished_at INTEGER,
  connection_id TEXT
) STRICT;
CREATE INDEX runs_queue ON ai_runs(status, created_at);
CREATE INDEX runs_spend ON ai_runs(user_id, created_at);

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
  created_at INTEGER NOT NULL,
  account_json TEXT CHECK (account_json IS NULL OR json_valid(account_json))
) STRICT;
CREATE INDEX connections_user ON ai_connections(user_id, created_at);

-- 작업별 기본 모델과, 서버가 제공하는 모델 가운데 끈 것.
CREATE TABLE ai_prefs (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  defaults_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(defaults_json)),
  off_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(off_json))
) STRICT;

CREATE TABLE chat_messages (
  id TEXT PRIMARY KEY,
  chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  run_id TEXT REFERENCES ai_runs(id) ON DELETE SET NULL,
  segment INTEGER NOT NULL DEFAULT 1,
  role TEXT NOT NULL CHECK (role IN ('user','assistant','tool')),
  text TEXT NOT NULL,
  provider_json TEXT CHECK (provider_json IS NULL OR json_valid(provider_json)),
  created_at INTEGER NOT NULL
) STRICT;
CREATE INDEX messages_chat ON chat_messages(chat_id, created_at);

CREATE TABLE proposals (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES ai_runs(id),
  work_id TEXT NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  target_kind TEXT NOT NULL CHECK (target_kind IN ('episode','bible','plot','foreshadow','summary')),
  target_id TEXT,
  base_version INTEGER,
  original_text TEXT NOT NULL DEFAULT '',
  proposed_json TEXT NOT NULL CHECK (json_valid(proposed_json)),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','edited','rejected')),
  accepted_chars INTEGER,
  created_at INTEGER NOT NULL,
  decided_at INTEGER
) STRICT;
CREATE INDEX proposals_target ON proposals(work_id, target_kind, target_id);

CREATE TABLE assets (
  id TEXT PRIMARY KEY,
  work_id TEXT NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  run_id TEXT REFERENCES ai_runs(id) ON DELETE SET NULL,
  parent_asset_id TEXT REFERENCES assets(id) ON DELETE SET NULL,
  storage_path TEXT NOT NULL UNIQUE,
  mime_type TEXT NOT NULL,
  byte_size INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  width INTEGER,
  height INTEGER,
  prompt TEXT,
  recipe_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(recipe_json)),
  created_at INTEGER NOT NULL,
  UNIQUE (work_id, id)
) STRICT;

CREATE TABLE image_styles (
  id TEXT PRIMARY KEY,
  work_id TEXT NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  guide TEXT NOT NULL,
  avoid TEXT NOT NULL DEFAULT '',
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  is_default INTEGER NOT NULL DEFAULT 0 CHECK (is_default IN (0,1)),
  version INTEGER NOT NULL DEFAULT 1,
  UNIQUE (work_id, id)
) STRICT;
CREATE UNIQUE INDEX one_default_style ON image_styles(work_id) WHERE is_default = 1;

CREATE TABLE entry_looks (
  id TEXT PRIMARY KEY,
  work_id TEXT NOT NULL,
  entry_id TEXT NOT NULL,
  name TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  from_episode_id TEXT,
  until_episode_id TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  UNIQUE (work_id, id),
  FOREIGN KEY (work_id, entry_id) REFERENCES bible_entries(work_id, id) ON DELETE CASCADE,
  FOREIGN KEY (work_id, from_episode_id) REFERENCES episodes(work_id, id),
  FOREIGN KEY (work_id, until_episode_id) REFERENCES episodes(work_id, id)
) STRICT;
CREATE INDEX looks_entry ON entry_looks(entry_id);

-- 어떤 기준 이미지를 넣어 만들었는지 기록한다.
CREATE TABLE asset_inputs (
  work_id TEXT NOT NULL,
  asset_id TEXT NOT NULL,
  input_asset_id TEXT NOT NULL,
  purpose TEXT NOT NULL CHECK (purpose IN ('style','character','place','item','edit_source')),
  PRIMARY KEY (asset_id, input_asset_id, purpose),
  FOREIGN KEY (work_id, asset_id) REFERENCES assets(work_id, id) ON DELETE CASCADE,
  FOREIGN KEY (work_id, input_asset_id) REFERENCES assets(work_id, id) ON DELETE CASCADE
) STRICT;

CREATE TABLE asset_links (
  work_id TEXT NOT NULL,
  asset_id TEXT NOT NULL,
  target_kind TEXT NOT NULL CHECK (target_kind IN ('work','episode','bible','note','look','style')),
  target_id TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'gallery' CHECK (role IN ('cover','reference','gallery','attachment')),
  PRIMARY KEY (asset_id, target_kind, target_id),
  FOREIGN KEY (work_id, asset_id) REFERENCES assets(work_id, id) ON DELETE CASCADE
) STRICT;
```

- `ai_runs`는 실행 기록이자 작업 큐다. 별도 큐 서버를 두지 않는다.
- `ai_runs.connection_id`에 값이 있으면 사용자의 키로 돌린 작업이라 월 한도에 넣지 않는다. 연결을 끊어도 기록이 남아야 해서 외래 키를 걸지 않는다.
- `ai_connections.key_sealed`는 작업자만 열 수 있게 암호화한 키다. 구독 연결에서는 로그인 코드나 토큰을 담는다. `account_json`에는 비밀이 아닌 등록 번호, 이메일, 요금제 이름만 둔다. 서버의 Claude Code 연결은 비밀 값이 없어 `key_sealed`가 비어 있다.
- 구독 연결을 끊으면 `error_code`를 `leaving`으로 바꿔 바로 숨기고, 작업자가 OpenAI에서 로그아웃한 뒤 행을 지운다.
- 암호화 방법은 [05. 구조, 보안, 운영](05-architecture-security.md#비밀-정보)에 있다.
- 작품을 지워도 `ai_runs`의 비용은 남는다. 이때 원고가 들어 있는 `input_json`, `context_json`, `output_text`는 비운다.
- 기준 이미지는 `asset_links`에서 `look` 또는 `style`에 `reference`로 연결한 이미지다. 여러 장을 둘 수 있다.
- `assets.recipe_json`에는 사용한 설정, 모습, 화풍의 ID와 버전, 비교 결과를 남긴다. 현재 버전과 다르거나 기준 이미지가 바뀌었으면 "옛 기준으로 만든 그림"으로 표시한다.
- 기준으로 쓰인 이미지를 지우려 하면 사용한 그림 수를 먼저 알린다.
- `asset_links.target_id`는 여러 테이블을 가리켜 외래 키를 걸 수 없다. 저장할 때 같은 작품인지 확인하고, 대상을 지우는 트랜잭션에서 연결도 지운다.

### 검색

```sql
CREATE TABLE search_map (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL,
  ref_id TEXT NOT NULL,
  UNIQUE (kind, ref_id)
) STRICT;
CREATE VIRTUAL TABLE search_index USING fts5(
  work_id UNINDEXED, title, body, tokenize = 'trigram'
);

CREATE TRIGGER episodes_ai AFTER INSERT ON episodes BEGIN
  INSERT INTO search_map(kind, ref_id) VALUES ('episode', new.id);
  INSERT INTO search_index(rowid, work_id, title, body)
    SELECT id, new.work_id, new.title, new.content_text FROM search_map WHERE kind='episode' AND ref_id=new.id;
END;
CREATE TRIGGER episodes_au AFTER UPDATE OF title, content_text ON episodes BEGIN
  UPDATE search_index SET title=new.title, body=new.content_text
    WHERE rowid=(SELECT id FROM search_map WHERE kind='episode' AND ref_id=new.id);
END;
CREATE TRIGGER episodes_ad AFTER DELETE ON episodes BEGIN
  DELETE FROM search_index WHERE rowid=(SELECT id FROM search_map WHERE kind='episode' AND ref_id=old.id);
  DELETE FROM search_map WHERE kind='episode' AND ref_id=old.id;
END;

CREATE TRIGGER bible_ai AFTER INSERT ON bible_entries BEGIN
  INSERT INTO search_map(kind, ref_id) VALUES ('bible', new.id);
  INSERT INTO search_index(rowid, work_id, title, body)
    SELECT id, new.work_id, new.name, new.aliases_json || ' ' || new.description FROM search_map WHERE kind='bible' AND ref_id=new.id;
END;
CREATE TRIGGER bible_au AFTER UPDATE OF name, aliases_json, description ON bible_entries BEGIN
  UPDATE search_index SET title=new.name, body=new.aliases_json || ' ' || new.description
    WHERE rowid=(SELECT id FROM search_map WHERE kind='bible' AND ref_id=new.id);
END;
CREATE TRIGGER bible_ad AFTER DELETE ON bible_entries BEGIN
  DELETE FROM search_index WHERE rowid=(SELECT id FROM search_map WHERE kind='bible' AND ref_id=old.id);
  DELETE FROM search_map WHERE kind='bible' AND ref_id=old.id;
END;

CREATE TRIGGER notes_ai AFTER INSERT ON notes BEGIN
  INSERT INTO search_map(kind, ref_id) VALUES ('note', new.id);
  INSERT INTO search_index(rowid, work_id, title, body)
    SELECT id, new.work_id, new.title, new.body FROM search_map WHERE kind='note' AND ref_id=new.id;
END;
CREATE TRIGGER notes_au AFTER UPDATE OF title, body ON notes BEGIN
  UPDATE search_index SET title=new.title, body=new.body
    WHERE rowid=(SELECT id FROM search_map WHERE kind='note' AND ref_id=new.id);
END;
CREATE TRIGGER notes_ad AFTER DELETE ON notes BEGIN
  DELETE FROM search_index WHERE rowid=(SELECT id FROM search_map WHERE kind='note' AND ref_id=old.id);
  DELETE FROM search_map WHERE kind='note' AND ref_id=old.id;
END;
```

**세 글자 미만은 다른 방법으로 찾는다.** trigram 색인은 세 글자 단위라서 "황제"를 `MATCH`로 찾으면 0건, `LIKE`로는 1건이 나왔다(Node 24.13, SQLite 3.50.4에서 실측). 한국어 인물명은 두 글자가 흔하다. 두 글자 이하는 해당 작품의 원본 테이블에 `LIKE`를 쓰고, 휴지통 항목은 어느 경로에서든 제외한다.

의미 기반 벡터 검색은 처음부터 넣지 않는다. 이름·별칭 검색과 회차 요약으로 시작하고, 실제로 못 찾는 사례가 쌓이면 추가한다.
