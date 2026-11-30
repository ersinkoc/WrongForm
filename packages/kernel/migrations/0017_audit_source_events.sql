SET LOCAL ROLE wrongform_platform;

ALTER TABLE core.audit_log ADD COLUMN source_event_id text;
ALTER TABLE core.audit_log ADD CONSTRAINT audit_log_source_event_id_key UNIQUE (source_event_id);

RESET ROLE;
