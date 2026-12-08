SET LOCAL ROLE wrongform_platform;

CREATE TABLE core.passkey_challenges (
  challenge_hash text PRIMARY KEY CHECK (challenge_hash ~ '^[0-9a-f]{64}$'),
  purpose text NOT NULL CHECK (purpose IN ('registration', 'authentication', 'mfa')),
  origin text NOT NULL CHECK (length(origin) BETWEEN 1 AND 2048),
  user_id text REFERENCES core.users (id),
  session_id text REFERENCES core.sessions (id),
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  CONSTRAINT passkey_challenges_scope_check CHECK (
    (purpose = 'authentication' AND user_id IS NULL AND session_id IS NULL) OR
    (purpose <> 'authentication' AND user_id IS NOT NULL AND session_id IS NOT NULL)
  ),
  CONSTRAINT passkey_challenges_window_check CHECK (expires_at > created_at AND
    (consumed_at IS NULL OR (consumed_at >= created_at AND consumed_at < expires_at)))
);

RESET ROLE;
