SET LOCAL ROLE wrongform_platform;

CREATE INDEX files_export_expiry_idx ON core.files (expires_at, id) WHERE owner_type = 'export' AND status = 'clean';

RESET ROLE;
