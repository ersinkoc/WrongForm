SET LOCAL ROLE wrongform_platform;

ALTER TABLE core.ai_digitize_jobs DROP CONSTRAINT ai_digitize_jobs_source_kind_check;
ALTER TABLE core.ai_digitize_jobs ADD CONSTRAINT ai_digitize_jobs_source_kind_check
  CHECK (source_kind IN ('pdf', 'images', 'docx'));

RESET ROLE;
