SET LOCAL ROLE wrongform_platform;

ALTER TABLE core.document_template_versions
  ADD COLUMN signing_policy jsonb,
  ADD CONSTRAINT document_template_versions_signing_policy_check
    CHECK (signing_policy IS NULL OR jsonb_typeof(signing_policy) = 'object');

RESET ROLE;
