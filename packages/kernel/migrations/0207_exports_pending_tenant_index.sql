SET LOCAL ROLE wrongform_platform;

CREATE INDEX exports_pending_tenant_idx
  ON core.exports (tenant_id) WHERE status IN ('queued', 'running');

RESET ROLE;
