CREATE INDEX submissions_inbox_order_idx
  ON core.submissions (tenant_id, form_id, created_at DESC NULLS LAST, id DESC)
  WHERE deleted_at IS NULL;

CREATE INDEX submissions_inbox_status_order_idx
  ON core.submissions (tenant_id, form_id, status, created_at DESC NULLS LAST, id DESC)
  WHERE deleted_at IS NULL;
