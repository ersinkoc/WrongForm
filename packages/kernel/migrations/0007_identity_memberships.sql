SET LOCAL ROLE wrongform_platform;

CREATE INDEX memberships_active_user_idx ON core.memberships (user_id, tenant_id) WHERE status = 'active';

RESET ROLE;
