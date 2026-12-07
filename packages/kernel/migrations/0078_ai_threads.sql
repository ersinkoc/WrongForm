SET LOCAL ROLE wrongform_platform;

CREATE TABLE core.ai_threads (
  id text PRIMARY KEY CHECK (id ~ '^ath_[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id text NOT NULL REFERENCES core.tenants (id),
  user_id text NOT NULL REFERENCES core.users (id),
  subject_type text NOT NULL CHECK (subject_type IN ('form', 'submission', 'dataset')),
  subject_id text NOT NULL CHECK (char_length(subject_id) BETWEEN 1 AND 128),
  feature text NOT NULL CHECK (char_length(feature) BETWEEN 1 AND 128),
  messages jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (
    CASE WHEN jsonb_typeof(messages) = 'array' THEN jsonb_array_length(messages) <= 200 ELSE false END
  ),
  revision bigint NOT NULL DEFAULT 1 CHECK (revision >= 1),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX ai_threads_owner_subject_idx ON core.ai_threads
  (tenant_id, user_id, subject_type, subject_id, feature, updated_at DESC, id DESC);

ALTER TABLE core.ai_threads ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.ai_threads FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON core.ai_threads
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));
GRANT SELECT, INSERT ON core.ai_threads TO wrongform_app;
GRANT UPDATE (messages, revision, updated_at) ON core.ai_threads TO wrongform_app;

RESET ROLE;
