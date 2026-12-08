ALTER TABLE core.workflow_webhook_requests OWNER TO wrongform_platform;

SET LOCAL ROLE wrongform_platform;

ALTER TABLE core.workflows
  ALTER CONSTRAINT workflow_current_version DEFERRABLE INITIALLY IMMEDIATE;

RESET ROLE;
