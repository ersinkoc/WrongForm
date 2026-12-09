SET LOCAL ROLE wrongform_platform;

ALTER TABLE core.submission_correction_requests
  ADD COLUMN authorization_nonce text,
  ADD COLUMN authorization_digest text,
  ADD COLUMN editor_digest text,
  ADD COLUMN authorization_expires_at timestamptz;

ALTER TABLE core.submission_correction_requests ADD CONSTRAINT correction_authorization_check CHECK (
  (authorization_nonce IS NULL AND authorization_digest IS NULL AND editor_digest IS NULL AND authorization_expires_at IS NULL)
  OR (authorization_nonce IS NOT NULL AND authorization_nonce ~ '^[A-Za-z0-9_-]{43}$'
    AND authorization_expires_at IS NOT NULL AND authorization_expires_at <= expires_at
    AND ((authorization_digest IS NOT NULL AND authorization_digest ~ '^[0-9a-f]{64}$' AND editor_digest IS NULL)
      OR (authorization_digest IS NULL AND editor_digest IS NOT NULL AND editor_digest ~ '^[0-9a-f]{64}$')))
);
GRANT UPDATE (authorization_nonce, authorization_digest, editor_digest, authorization_expires_at)
  ON core.submission_correction_requests TO wrongform_app;

RESET ROLE;
