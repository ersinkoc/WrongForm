SET LOCAL ROLE wrongform_platform;

CREATE TABLE core.passkey_credentials (
  id text PRIMARY KEY CHECK (id ~ '^pky_[0-9A-HJKMNP-TV-Z]{26}$'),
  user_id text NOT NULL REFERENCES core.users (id),
  rp_id text NOT NULL CHECK (length(rp_id) BETWEEN 1 AND 253),
  credential_id text NOT NULL CHECK (length(credential_id) BETWEEN 1 AND 1368 AND credential_id ~ '^[A-Za-z0-9_-]+$'),
  public_key bytea NOT NULL CHECK (octet_length(public_key) BETWEEN 1 AND 8192),
  counter bigint NOT NULL CHECK (counter BETWEEN 0 AND 4294967295),
  label text NOT NULL CHECK (length(label) BETWEEN 1 AND 80),
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  last_used_at timestamptz,
  revoked_at timestamptz,
  CONSTRAINT passkey_credentials_rp_credential_key UNIQUE (rp_id, credential_id)
);

CREATE INDEX passkey_credentials_live_owner_idx ON core.passkey_credentials (user_id, rp_id, created_at, id) WHERE revoked_at IS NULL;

RESET ROLE;
