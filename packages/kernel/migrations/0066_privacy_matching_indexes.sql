SET LOCAL ROLE wrongform_platform;

CREATE INDEX form_versions_privacy_scan_idx ON core.form_versions (tenant_id, id);
CREATE INDEX submissions_privacy_scan_idx ON core.submissions (tenant_id, form_version_id, id) WHERE anonymized_at IS NULL;

RESET ROLE;
