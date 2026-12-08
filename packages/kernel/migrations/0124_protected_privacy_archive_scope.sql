SET LOCAL ROLE wrongform_platform;

ALTER TABLE core.gdpr_requests ADD COLUMN protected_workspaces text[] NOT NULL DEFAULT '{}';
ALTER TABLE core.gdpr_requests ADD CONSTRAINT gdpr_requests_protected_workspaces_check CHECK (
  array_position(protected_workspaces, NULL) IS NULL
  AND (cardinality(protected_workspaces) = 0 OR (kind = 'export' AND status = 'completed' AND result_file_id IS NOT NULL))
);

GRANT UPDATE (protected_workspaces) ON core.gdpr_requests TO wrongform_app;

RESET ROLE;
