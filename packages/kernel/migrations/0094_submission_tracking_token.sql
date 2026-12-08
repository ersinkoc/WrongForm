ALTER TABLE core.submissions
  ADD COLUMN tracking_token_hash text,
  ADD CONSTRAINT submissions_tracking_token_hash_check CHECK (tracking_token_hash ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT submissions_tracking_token_hash_key UNIQUE (tracking_token_hash);
