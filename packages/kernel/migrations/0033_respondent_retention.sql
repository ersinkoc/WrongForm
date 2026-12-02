SET LOCAL ROLE wrongform_platform;

CREATE INDEX respondent_drafts_expiry_idx ON core.respondent_drafts (expires_at, tenant_id, session_id);
CREATE INDEX respondent_verifications_expiry_idx ON core.respondent_verifications (expires_at, tenant_id, session_id, channel);

RESET ROLE;
