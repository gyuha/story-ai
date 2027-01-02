-- 구독으로 연결한 계정. 로그인할 때 받은 client_id와 확인한 이메일, 계정 번호를 담는다. 토큰은 key_sealed에만 둔다.
ALTER TABLE ai_connections ADD COLUMN account_json TEXT CHECK (account_json IS NULL OR json_valid(account_json));
