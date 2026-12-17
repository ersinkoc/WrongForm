SET LOCAL ROLE wrongform_platform;

ALTER TABLE core.payment_intents
  ADD COLUMN checkout_data_ciphertext bytea,
  ADD COLUMN checkout_data_key_version integer,
  ADD CONSTRAINT payment_intents_checkout_data_check CHECK (
    (checkout_data_ciphertext IS NULL AND checkout_data_key_version IS NULL)
    OR (checkout_data_ciphertext IS NOT NULL AND octet_length(checkout_data_ciphertext) > 0
      AND checkout_data_key_version IS NOT NULL AND checkout_data_key_version > 0)
  );

RESET ROLE;
