SET LOCAL ROLE wrongform_platform;

ALTER TABLE core.scim_users ADD COLUMN directory_manages_role boolean NOT NULL DEFAULT true;
UPDATE core.scim_users s SET directory_manages_role = false
FROM core.memberships m JOIN core.roles r ON r.tenant_id = m.tenant_id AND r.id = m.role_id
WHERE s.tenant_id = m.tenant_id AND s.user_id = m.user_id AND (r.key <> 'viewer' OR NOT r.is_system);

GRANT UPDATE (directory_manages_role) ON core.scim_users TO wrongform_app;

RESET ROLE;
