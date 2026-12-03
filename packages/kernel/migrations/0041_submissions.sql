SET LOCAL ROLE wrongform_platform;

CREATE TABLE core.submissions (
  id text PRIMARY KEY CHECK (id ~ '^sub_[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id text NOT NULL,
  form_id text NOT NULL,
  form_version_id text NOT NULL,
  number bigint NOT NULL CHECK (number BETWEEN 1 AND 9007199254740991),
  link_id text,
  session_id text,
  status text NOT NULL DEFAULT 'new' CHECK (status <> ''),
  values jsonb NOT NULL CHECK (jsonb_typeof(values) = 'object'),
  encrypted_values bytea,
  key_version int,
  meta jsonb NOT NULL CHECK (jsonb_typeof(meta) = 'object'),
  respondent_email core.citext,
  tags text[] NOT NULL DEFAULT '{}',
  assignee_id text,
  edit_token_hash text CHECK (edit_token_hash ~ '^[0-9a-f]{64}$'),
  edit_token_expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  anonymized_at timestamptz,
  UNIQUE (form_id, number),
  UNIQUE (tenant_id, id),
  UNIQUE (edit_token_hash),
  CONSTRAINT submissions_version_fkey FOREIGN KEY (tenant_id, form_id, form_version_id)
    REFERENCES core.form_versions (tenant_id, form_id, id),
  CONSTRAINT submissions_link_fkey FOREIGN KEY (tenant_id, form_id, link_id)
    REFERENCES core.access_links (tenant_id, form_id, id),
  CONSTRAINT submissions_session_fkey FOREIGN KEY (tenant_id, session_id)
    REFERENCES core.respondent_sessions (tenant_id, id),
  CONSTRAINT submissions_edit_token_check CHECK ((edit_token_hash IS NULL) = (edit_token_expires_at IS NULL)),
  CONSTRAINT submissions_encryption_check CHECK ((encrypted_values IS NULL) = (key_version IS NULL) AND (key_version IS NULL OR key_version > 0))
);

CREATE TABLE core.form_submission_counters (
  form_id text PRIMARY KEY,
  tenant_id text NOT NULL,
  last_number bigint NOT NULL CHECK (last_number BETWEEN 1 AND 9007199254740991),
  CONSTRAINT form_submission_counters_form_fkey FOREIGN KEY (tenant_id, form_id)
    REFERENCES core.forms (tenant_id, id)
);

CREATE TABLE core.submission_events (
  id text PRIMARY KEY CHECK (id ~ '^evt_[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id text NOT NULL,
  submission_id text NOT NULL,
  type text NOT NULL CHECK (type <> ''),
  actor jsonb NOT NULL CHECK (jsonb_typeof(actor) = 'object'),
  data jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(data) = 'object'),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT submission_events_submission_fkey FOREIGN KEY (tenant_id, submission_id)
    REFERENCES core.submissions (tenant_id, id)
);

CREATE INDEX submissions_form_created_idx ON core.submissions (tenant_id, form_id, created_at DESC);
CREATE INDEX submissions_form_status_idx ON core.submissions (tenant_id, form_id, status);
CREATE INDEX submissions_email_idx ON core.submissions (tenant_id, respondent_email);
CREATE INDEX submissions_values_idx ON core.submissions USING GIN (values jsonb_path_ops);
CREATE INDEX submissions_tags_idx ON core.submissions USING GIN (tags);
CREATE INDEX submission_events_timeline_idx ON core.submission_events (tenant_id, submission_id, created_at, id);

ALTER TABLE core.submissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.submissions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON core.submissions
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

ALTER TABLE core.form_submission_counters ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.form_submission_counters FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON core.form_submission_counters
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

ALTER TABLE core.submission_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.submission_events FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON core.submission_events
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

GRANT SELECT, INSERT ON core.submissions, core.form_submission_counters, core.submission_events TO wrongform_app;
GRANT UPDATE (last_number) ON core.form_submission_counters TO wrongform_app;

RESET ROLE;
