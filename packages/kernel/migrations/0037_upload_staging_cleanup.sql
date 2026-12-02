SET LOCAL ROLE wrongform_platform;
ALTER TABLE core.uploads ADD COLUMN staged_deleted_at timestamptz;
CREATE INDEX uploads_pending_stage_cleanup_idx ON core.uploads (id)
  WHERE staged_deleted_at IS NULL AND offset_bytes = length;
GRANT UPDATE (staged_deleted_at) ON core.uploads TO wrongform_app;
RESET ROLE;
