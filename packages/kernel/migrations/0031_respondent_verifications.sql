SET LOCAL ROLE wrongform_platform;

ALTER TABLE core.respondent_sessions ADD COLUMN verification_failures int NOT NULL DEFAULT 0 CHECK (verification_failures BETWEEN 0 AND 5);

GRANT UPDATE (verification_failures) ON core.respondent_sessions TO wrongform_app;

CREATE TABLE core.respondent_verifications (
  tenant_id text NOT NULL,
  session_id text NOT NULL,
  channel text NOT NULL CHECK (channel IN ('email', 'phone')),
  nonce text NOT NULL CHECK (nonce ~ '^[A-Za-z0-9_-]{43}$'),
  code_hash text NOT NULL CHECK (code_hash ~ '^[0-9a-f]{64}$'),
  recipient_ciphertext bytea NOT NULL CHECK (octet_length(recipient_ciphertext) >= 30),
  key_version int NOT NULL CHECK (key_version > 0),
  issued_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  closed_at timestamptz,
  PRIMARY KEY (tenant_id, session_id, channel),
  CONSTRAINT respondent_verifications_session_fkey FOREIGN KEY (tenant_id, session_id)
    REFERENCES core.respondent_sessions (tenant_id, id),
  CONSTRAINT respondent_verifications_times_check CHECK (
    expires_at > issued_at AND expires_at <= issued_at + interval '10 minutes'
    AND (closed_at IS NULL OR closed_at >= issued_at)
  )
);

ALTER TABLE core.respondent_verifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.respondent_verifications FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON core.respondent_verifications
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

GRANT SELECT, INSERT ON core.respondent_verifications TO wrongform_app;
GRANT UPDATE (nonce, code_hash, recipient_ciphertext, key_version, issued_at, expires_at, closed_at)
  ON core.respondent_verifications TO wrongform_app;

RESET ROLE;
