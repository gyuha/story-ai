-- 첫 스키마. 적용한 뒤에는 고치지 않고 새 번호의 파일을 더한다.
-- 계정 테이블의 모양은 Better Auth 1.7.32가 요구하는 그대로다.
create table "users" ("id" text not null primary key, "name" text not null, "email" text not null unique, "emailVerified" integer not null, "image" text, "createdAt" date not null, "updatedAt" date not null, "role" text not null, "status" text not null, "monthlyLimitMicros" integer not null);
create table "session" ("id" text not null primary key, "expiresAt" date not null, "token" text not null unique, "createdAt" date not null, "updatedAt" date not null, "ipAddress" text, "userAgent" text, "userId" text not null references "users" ("id") on delete cascade);
create table "account" ("id" text not null primary key, "accountId" text not null, "providerId" text not null, "userId" text not null references "users" ("id") on delete cascade, "accessToken" text, "refreshToken" text, "idToken" text, "accessTokenExpiresAt" date, "refreshTokenExpiresAt" date, "scope" text, "password" text, "createdAt" date not null, "updatedAt" date not null);
create table "verification" ("id" text not null primary key, "identifier" text not null, "value" text not null, "expiresAt" date not null, "createdAt" date not null, "updatedAt" date not null);
create table "passkey" ("id" text not null primary key, "name" text, "publicKey" text not null, "userId" text not null references "users" ("id") on delete cascade, "credentialID" text not null, "counter" integer not null, "deviceType" text not null, "backedUp" integer not null, "transports" text, "createdAt" date, "aaguid" text);
create index "session_userId_idx" on "session" ("userId");
create index "account_userId_idx" on "account" ("userId");
create index "verification_identifier_idx" on "verification" ("identifier");
create index "passkey_userId_idx" on "passkey" ("userId");
create index "passkey_credentialID_idx" on "passkey" ("credentialID");
CREATE UNIQUE INDEX one_owner ON users(role) WHERE role = 'owner';

CREATE TABLE login_attempts (
  key TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  reset_at INTEGER NOT NULL
) STRICT;




-- 초대와 계정 복구 링크. 원문 토큰은 저장하지 않는다.
CREATE TABLE access_links (
  token_hash TEXT PRIMARY KEY,
  purpose TEXT NOT NULL CHECK (purpose IN ('invite','recovery','owner_setup')),
  user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
  monthly_limit_micros INTEGER,
  expires_at INTEGER NOT NULL,
  used_at INTEGER
) STRICT;

CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL CHECK (json_valid(value_json)),
  updated_at INTEGER NOT NULL
) STRICT;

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
  finished_at INTEGER
) STRICT;
CREATE INDEX runs_queue ON ai_runs(status, created_at);
CREATE INDEX runs_spend ON ai_runs(user_id, created_at);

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

-- 잘못 찾은 이름을 회차별로 제외한다.
CREATE TABLE mention_exclusions (
  work_id TEXT NOT NULL,
  episode_id TEXT NOT NULL,
  entry_id TEXT NOT NULL,
  PRIMARY KEY (episode_id, entry_id),
  FOREIGN KEY (work_id, episode_id) REFERENCES episodes(work_id, id) ON DELETE CASCADE,
  FOREIGN KEY (work_id, entry_id) REFERENCES bible_entries(work_id, id) ON DELETE CASCADE
) STRICT;
