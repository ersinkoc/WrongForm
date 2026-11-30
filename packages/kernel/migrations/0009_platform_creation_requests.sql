SET LOCAL ROLE wrongform_platform;

CREATE TABLE core.platform_creation_requests (
  actor_id text NOT NULL,
  operation text NOT NULL,
  key_hash text NOT NULL,
  request_hash text NOT NULL,
  response jsonb,
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (actor_id, operation, key_hash)
);

CREATE INDEX platform_creation_requests_expiry_idx ON core.platform_creation_requests (expires_at);

RESET ROLE;
