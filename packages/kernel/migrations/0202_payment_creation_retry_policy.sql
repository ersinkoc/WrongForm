SET LOCAL ROLE wrongform_platform;

ALTER TABLE core.payment_intents
  ADD COLUMN create_is_idempotent boolean NOT NULL DEFAULT true;

ALTER TABLE core.payment_refunds
  ADD COLUMN create_is_idempotent boolean NOT NULL DEFAULT true;

RESET ROLE;
