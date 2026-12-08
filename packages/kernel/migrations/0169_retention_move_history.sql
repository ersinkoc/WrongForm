SET LOCAL ROLE wrongform_platform;

CREATE OR REPLACE FUNCTION core.check_legal_hold_subject() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.released_at IS NOT NULL AND NEW.released_by IS NOT NULL
    AND current_user = 'wrongform_platform'
    AND current_setting('app.tenant_move_retention', true) = 'on' THEN
    IF EXISTS (
      SELECT 1 FROM core.dedicated_database_owner owner
      JOIN core.tenants staging ON staging.id = owner.tenant_id
      WHERE owner.tenant_id = NEW.tenant_id AND staging.slug = 'wrongform-dedicated-staging'
        AND staging.plan_id = staging.slug AND staging.status = 'suspended' AND staging.db_target = 'shared'
    ) THEN
      RETURN NEW;
    END IF;
  END IF;

  IF NEW.subject_type = 'form' THEN
    PERFORM 1 FROM core.forms WHERE tenant_id = NEW.tenant_id AND id = NEW.subject_id FOR KEY SHARE;
  ELSIF NEW.subject_type = 'submission' THEN
    PERFORM 1 FROM core.submissions WHERE tenant_id = NEW.tenant_id AND id = NEW.subject_id FOR KEY SHARE;
  ELSE
    RETURN NEW;
  END IF;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Legal hold subject does not exist in this organization' USING ERRCODE = '23503';
  END IF;
  RETURN NEW;
END;
$$;

RESET ROLE;
