SET LOCAL ROLE wrongform_platform;

CREATE INDEX payment_intents_inbox_idx
  ON core.payment_intents (tenant_id, form_id, consumed_by) WHERE consumed_by IS NOT NULL;

RESET ROLE;
