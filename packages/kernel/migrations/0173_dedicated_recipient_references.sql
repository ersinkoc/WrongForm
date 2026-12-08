SET LOCAL ROLE wrongform_platform;

LOCK TABLE core.ai_threads, core.notifications, core.workflow_email_digests IN SHARE ROW EXCLUSIVE MODE;

CREATE TABLE core.tenant_user_references (
  tenant_id text NOT NULL REFERENCES core.tenants (id),
  user_id text NOT NULL,
  primary_user_id text REFERENCES core.users (id) ON DELETE CASCADE,
  PRIMARY KEY (tenant_id, user_id),
  CONSTRAINT tenant_user_references_primary_id_match CHECK (primary_user_id = user_id)
);
CREATE INDEX tenant_user_references_primary_id_idx ON core.tenant_user_references (primary_user_id)
  WHERE primary_user_id IS NOT NULL;

ALTER TABLE core.tenant_user_references ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.tenant_user_references FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON core.tenant_user_references
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));
GRANT SELECT (tenant_id, user_id) ON core.tenant_user_references TO wrongform_app;

INSERT INTO core.tenant_user_references (tenant_id, user_id, primary_user_id)
SELECT tenant_id, user_id, user_id FROM core.ai_threads
UNION SELECT tenant_id, user_id, user_id FROM core.notifications
UNION SELECT tenant_id, user_id, user_id FROM core.workflow_email_digests;

CREATE FUNCTION core.ensure_tenant_recipient() RETURNS trigger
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

  RAISE EXCEPTION 'Recipient account does not exist in this database' USING ERRCODE = '23503';
END;
$$;
REVOKE ALL ON FUNCTION core.ensure_tenant_recipient() FROM PUBLIC;

CREATE TRIGGER ai_threads_ensure_recipient BEFORE INSERT OR UPDATE OF tenant_id, user_id ON core.ai_threads
  FOR EACH ROW EXECUTE FUNCTION core.ensure_tenant_recipient();
CREATE TRIGGER notifications_ensure_recipient BEFORE INSERT OR UPDATE OF tenant_id, user_id ON core.notifications
  FOR EACH ROW EXECUTE FUNCTION core.ensure_tenant_recipient();
CREATE TRIGGER workflow_email_digests_ensure_recipient BEFORE INSERT OR UPDATE OF tenant_id, user_id ON core.workflow_email_digests
  FOR EACH ROW EXECUTE FUNCTION core.ensure_tenant_recipient();

ALTER TABLE core.ai_threads
  ADD CONSTRAINT ai_threads_recipient_fkey FOREIGN KEY (tenant_id, user_id)
    REFERENCES core.tenant_user_references (tenant_id, user_id),
  DROP CONSTRAINT ai_threads_user_id_fkey;
ALTER TABLE core.notifications
  ADD CONSTRAINT notifications_recipient_fkey FOREIGN KEY (tenant_id, user_id)
    REFERENCES core.tenant_user_references (tenant_id, user_id),
  DROP CONSTRAINT notifications_user_id_fkey;
ALTER TABLE core.workflow_email_digests
  ADD CONSTRAINT workflow_email_digests_recipient_fkey FOREIGN KEY (tenant_id, user_id)
    REFERENCES core.tenant_user_references (tenant_id, user_id),
  DROP CONSTRAINT workflow_email_digests_user_id_fkey;

RESET ROLE;
