SET LOCAL ROLE wrongform_platform;

CREATE OR REPLACE FUNCTION core.check_document_sources() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE restore_revoked boolean := false;
BEGIN
  IF NEW.revoked_at IS NOT NULL AND current_user = 'wrongform_platform'
    AND current_setting('app.tenant_move_archives', true) = 'on' THEN
    SELECT EXISTS (
      SELECT 1 FROM core.dedicated_database_owner owner
      JOIN core.tenants staging ON staging.id = owner.tenant_id
      WHERE owner.tenant_id = NEW.tenant_id AND staging.slug = 'wrongform-dedicated-staging'
        AND staging.plan_id = staging.slug AND staging.status = 'suspended' AND staging.db_target = 'shared'
    ) INTO restore_revoked;
  END IF;

  -- Response retention locks the same row before marking a response deleted.
  PERFORM s.id FROM core.submissions s
  JOIN core.document_templates t ON t.tenant_id = s.tenant_id AND t.id = NEW.template_id
    AND (t.form_id IS NULL OR t.form_id = s.form_id)
  WHERE s.tenant_id = NEW.tenant_id AND s.id = NEW.submission_id AND (s.deleted_at IS NULL OR restore_revoked)
  FOR SHARE OF s;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Document requires an active response and a matching template'
      USING ERRCODE = '23503';
  END IF;

  PERFORM f.id FROM core.files f
  WHERE f.tenant_id = NEW.tenant_id AND f.id = NEW.file_id AND f.owner_type = 'document' AND f.owner_id = NEW.id
    AND f.mime = 'application/pdf'
    AND ((f.status = 'clean' AND f.sha256 = NEW.sha256)
      OR (restore_revoked AND f.status = 'deleted' AND f.sha256 IS NULL))
  FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Document requires its own clean PDF with the matching hash'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END
$$;

RESET ROLE;
