SET LOCAL ROLE wrongform_platform;

ALTER TABLE core.respondent_session_locations
  ADD COLUMN resume_route_digest text;
ALTER TABLE core.respondent_session_locations ADD CONSTRAINT respondent_session_locations_resume_route_check
  CHECK (resume_route_digest ~ '^[0-9a-f]{64}$');
CREATE UNIQUE INDEX respondent_session_locations_resume_route_idx ON core.respondent_session_locations (resume_route_digest);
GRANT UPDATE (resume_route_digest) ON core.respondent_session_locations TO wrongform_app;

RESET ROLE;
