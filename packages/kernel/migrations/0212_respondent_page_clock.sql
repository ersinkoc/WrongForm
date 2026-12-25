SET LOCAL ROLE wrongform_platform;

ALTER TABLE core.respondent_sessions ADD COLUMN page_clock jsonb NOT NULL DEFAULT '{}',
  ADD CONSTRAINT respondent_sessions_page_clock_check CHECK (jsonb_typeof(page_clock) = 'object');

GRANT UPDATE (page_clock) ON core.respondent_sessions TO wrongform_app;
RESET ROLE;
