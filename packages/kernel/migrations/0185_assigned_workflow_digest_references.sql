SET LOCAL ROLE wrongform_platform;

CREATE OR REPLACE FUNCTION core.ensure_tenant_recipient() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  PERFORM 1 FROM core.users WHERE id = NEW.user_id FOR KEY SHARE;
  IF FOUND THEN
    INSERT INTO core.tenant_user_references (tenant_id, user_id, primary_user_id)
    VALUES (NEW.tenant_id, NEW.user_id, NEW.user_id) ON CONFLICT DO NOTHING;
    RETURN NEW;
  END IF;

  IF session_user = 'wrongform_platform' AND current_setting('app.tenant_move_recipients', true) = 'on' THEN
    IF EXISTS (
      SELECT 1 FROM core.dedicated_database_owner owner
      JOIN core.tenants staging ON staging.id = owner.tenant_id
      WHERE owner.tenant_id = NEW.tenant_id AND staging.slug = 'wrongform-dedicated-staging'
        AND staging.plan_id = staging.slug AND staging.status = 'suspended' AND staging.db_target = 'shared'
    ) THEN
      RETURN NEW;
    END IF;
  END IF;

  IF TG_TABLE_NAME = 'ai_threads' AND session_user = 'wrongform_platform'
    AND current_setting('app.assigned_builder_owner', true) = NEW.tenant_id || ':' || NEW.user_id
    AND EXISTS (
      SELECT 1 FROM core.tenant_user_references recipient
      JOIN core.dedicated_database_owner owner ON owner.tenant_id = recipient.tenant_id
      JOIN core.tenants t ON t.id = owner.tenant_id AND t.status = 'active'
      WHERE recipient.tenant_id = NEW.tenant_id AND recipient.user_id = NEW.user_id AND recipient.primary_user_id IS NULL
    ) THEN
    RETURN NEW;
  END IF;

  IF TG_TABLE_NAME = 'notifications' AND session_user = 'wrongform_platform'
    AND current_setting('app.assigned_workflow_notices', true) = NEW.tenant_id
    AND EXISTS (
      SELECT 1 FROM core.tenant_user_references recipient
      JOIN core.dedicated_database_owner owner ON owner.tenant_id = recipient.tenant_id
      JOIN core.tenants t ON t.id = owner.tenant_id AND t.status = 'active'
      WHERE recipient.tenant_id = NEW.tenant_id AND recipient.user_id = NEW.user_id AND recipient.primary_user_id IS NULL
    ) THEN
      RETURN NEW;
  END IF;

  IF TG_TABLE_NAME = 'workflow_email_digests' AND session_user = 'wrongform_platform'
    AND current_setting('app.assigned_workflow_digest_owner', true) = NEW.tenant_id || ':' || NEW.user_id
    AND EXISTS (
      SELECT 1 FROM core.tenant_user_references recipient
      JOIN core.dedicated_database_owner owner ON owner.tenant_id = recipient.tenant_id
      JOIN core.tenants t ON t.id = owner.tenant_id AND t.status = 'active'
      WHERE recipient.tenant_id = NEW.tenant_id AND recipient.user_id = NEW.user_id AND recipient.primary_user_id IS NULL
    ) THEN
      RETURN NEW;
  END IF;

  RAISE EXCEPTION 'Recipient account does not exist in this database' USING ERRCODE = '23503';
END;
$$;
RESET ROLE;
