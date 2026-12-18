BEGIN;

INSERT INTO core.plans (id, name, limits) VALUES ('upgrade-fixture', 'Upgrade fixture', '{}');
INSERT INTO core.tenants (id, slug, name, status, plan_id)
VALUES ('tnt_00000000000000000000000001', 'upgrade-fixture', 'Upgrade fixture', 'active', 'upgrade-fixture');
INSERT INTO core.users (id, email, name, password_hash)
VALUES ('usr_00000000000000000000000001', 'upgrade-fixture@example.test', 'Upgrade fixture', :'member_hash');
INSERT INTO core.roles (id, tenant_id, key, name, permissions)
VALUES ('rol_00000000000000000000000001', 'tnt_00000000000000000000000001', 'owner', 'Fixture owner',
        ARRAY['forms:read', 'forms:create', 'forms:edit', 'forms:publish', 'links:manage', 'submissions:read']);
INSERT INTO core.memberships (id, tenant_id, user_id, role_id, status)
VALUES ('mem_00000000000000000000000001', 'tnt_00000000000000000000000001', 'usr_00000000000000000000000001',
        'rol_00000000000000000000000001', 'active');
INSERT INTO core.workspaces (id, tenant_id, name)
VALUES ('ws_00000000000000000000000001', 'tnt_00000000000000000000000001', 'Upgrade fixture');
INSERT INTO core.tenant_plugins (tenant_id, plugin_id, enabled)
VALUES ('tnt_00000000000000000000000001', 'core-fields', true);
\if :pdf_enabled
UPDATE core.roles
SET permissions = permissions || ARRAY['documents:read', 'documents:generate']
WHERE id = 'rol_00000000000000000000000001';
INSERT INTO core.tenant_plugins (tenant_id, plugin_id, enabled)
VALUES ('tnt_00000000000000000000000001', 'pdf-chromium', true);
\endif
INSERT INTO core.api_keys (id, tenant_id, name, prefix, token_hash, scopes, created_by, expires_at)
SELECT 'key_00000000000000000000000001', tenant_id, 'Upgrade probe', :'key_prefix', :'key_digest', permissions,
       'usr_00000000000000000000000001', now() + interval '30 minutes'
FROM core.roles WHERE id = 'rol_00000000000000000000000001';

COMMIT;
