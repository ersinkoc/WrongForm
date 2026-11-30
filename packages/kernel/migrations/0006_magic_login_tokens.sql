SET LOCAL ROLE wrongform_platform;

CREATE TABLE core.magic_login_tokens (
  token_hash text PRIMARY KEY CHECK (token_hash ~ '^[a-f0-9]{64}$'),
  user_id text NOT NULL REFERENCES core.users (id),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz
);

CREATE INDEX magic_login_tokens_expiry_idx ON core.magic_login_tokens (expires_at);

RESET ROLE;
