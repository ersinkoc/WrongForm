SET LOCAL ROLE wrongform_platform;

ALTER TABLE core.workflow_versions
  ADD COLUMN script_lock jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(script_lock) = 'object');

RESET ROLE;
