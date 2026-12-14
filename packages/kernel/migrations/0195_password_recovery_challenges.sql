SET LOCAL ROLE wrongform_platform;

CREATE TABLE core.password_recovery_challenges (
  challenge_hash text PRIMARY KEY CHECK (challenge_hash ~ '^[0-9a-f]{64}$'),
  browser_hash text NOT NULL CHECK (browser_hash ~ '^[0-9a-f]{64}$'),
  account_hash bytea NOT NULL CHECK (octet_length(account_hash) = 32),
  user_id text NOT NULL REFERENCES core.users (id),
  origin text NOT NULL CHECK (length(origin) BETWEEN 1 AND 2048),
  method text NOT NULL CHECK (method IN ('email', 'passkey')),
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  CONSTRAINT password_recovery_window_check CHECK (expires_at > created_at AND
    (consumed_at IS NULL OR (consumed_at >= created_at AND consumed_at < expires_at)))
);

RESET ROLE;
