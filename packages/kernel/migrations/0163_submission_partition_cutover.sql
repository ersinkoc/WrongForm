SET LOCAL ROLE wrongform_platform;

CREATE FUNCTION core.sync_partitioned_submission() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO core.submission_keys (id, tenant_id, form_id, number, created_at, edit_token_hash, tracking_token_hash)
      SELECT id, tenant_id, form_id, number, created_at, edit_token_hash, tracking_token_hash FROM submission_new ORDER BY id;
  ELSIF TG_OP = 'UPDATE' THEN
    UPDATE core.submission_keys key SET tenant_id = n.tenant_id, form_id = n.form_id,
      number = n.number, created_at = n.created_at, edit_token_hash = n.edit_token_hash, tracking_token_hash = n.tracking_token_hash
    FROM submission_new n JOIN submission_old o USING (id)
    WHERE key.id = o.id AND key.tenant_id = o.tenant_id
      AND (o.tenant_id, o.form_id, o.number, o.created_at, o.edit_token_hash, o.tracking_token_hash)
        IS DISTINCT FROM (n.tenant_id, n.form_id, n.number, n.created_at, n.edit_token_hash, n.tracking_token_hash);
    DELETE FROM core.submission_insights insight USING submission_new n JOIN submission_old o USING (id)
      WHERE insight.tenant_id = n.tenant_id AND insight.submission_id = n.id
        AND o.anonymized_at IS NULL AND n.anonymized_at IS NOT NULL;
  ELSE
    DELETE FROM core.submission_keys key USING submission_old o
      WHERE key.id = o.id AND key.tenant_id = o.tenant_id;
  END IF;

  IF TG_OP IN ('UPDATE', 'DELETE') THEN
    DELETE FROM core.submissions_previous previous USING submission_old o
      WHERE previous.id = o.id AND previous.tenant_id = o.tenant_id;
  END IF;
  IF TG_OP IN ('INSERT', 'UPDATE') THEN
    INSERT INTO core.submissions_previous SELECT n.* FROM submission_new n ORDER BY n.id;
  END IF;
  RETURN NULL;
END;
$$;

CREATE FUNCTION core.submission_cutover_complete() RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog
AS $$
  SELECT EXISTS (
    SELECT 1 FROM core.submission_partition_state WHERE singleton AND copy_complete
      AND source_oid = pg_catalog.to_regclass('core.submissions_previous')::oid::text
      AND shadow_oid = pg_catalog.to_regclass('core.submissions')::oid::text
      AND 3 = (
        SELECT count(*) FROM pg_catalog.pg_trigger WHERE tgrelid = pg_catalog.to_regclass('core.submissions')
          AND tgname IN ('submission_partition_insert', 'submission_partition_update', 'submission_partition_delete') AND tgenabled = 'O'
          AND tgfoid = 'core.sync_partitioned_submission()'::regprocedure
      )
  )
$$;

CREATE FUNCTION core.drop_legacy_submission_references() RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog
AS $$
DECLARE
  reference record;
  checked text[] := ARRAY[]::text[];
  required text[] := ARRAY['documents', 'gdpr_erase_targets', 'submission_correction_requests', 'submission_events', 'submission_insights'];
BEGIN
  FOR reference IN
    SELECT c.conrelid, c.conname, c.conkey, c.confdeltype, t.relname, ns.nspname
    FROM pg_catalog.pg_constraint c
    JOIN pg_catalog.pg_class t ON t.oid = c.conrelid
    JOIN pg_catalog.pg_namespace ns ON ns.oid = t.relnamespace
    WHERE c.confrelid = 'core.submissions'::regclass AND c.contype = 'f' AND c.conparentid = 0
    ORDER BY ns.nspname, t.relname
  LOOP
    IF reference.nspname <> 'core'
      OR NOT reference.relname = ANY(required || ARRAY['submission_events_previous', 'submission_events_next_other'])
      OR reference.relname = ANY(checked) THEN
      RAISE EXCEPTION 'An unexpected reference points to the response table';
    END IF;
    EXECUTE format('LOCK TABLE ONLY core.%I IN ACCESS EXCLUSIVE MODE NOWAIT', reference.relname);
    IF NOT EXISTS (
      SELECT FROM pg_catalog.pg_constraint c
      WHERE c.conrelid = reference.conrelid AND c.conname = reference.relname || '_submission_key_fkey'
        AND c.contype = 'f' AND c.conparentid = 0 AND c.convalidated AND NOT c.condeferrable
        AND c.confupdtype = 'a' AND c.confmatchtype = 's' AND c.confdeltype = reference.confdeltype
        AND c.confrelid = 'core.submission_keys'::regclass AND c.conkey = reference.conkey
        AND ARRAY(SELECT attr.attname FROM unnest(c.confkey) WITH ORDINALITY AS key(number, position)
          JOIN pg_catalog.pg_attribute attr ON attr.attrelid = c.confrelid AND attr.attnum = key.number ORDER BY key.position)
          = ARRAY['tenant_id', 'id']::name[]
    ) THEN
      RAISE EXCEPTION 'A response identity reference is not validated';
    END IF;
    EXECUTE format('ALTER TABLE core.%I DROP CONSTRAINT %I', reference.relname, reference.conname);
    checked := array_append(checked, reference.relname::text);
  END LOOP;
  IF NOT required <@ checked THEN
    RAISE EXCEPTION 'An expected response reference is missing';
  END IF;
END;
$$;

CREATE FUNCTION core.cutover_submissions() RETURNS boolean
LANGUAGE plpgsql SET search_path = pg_catalog
AS $$
DECLARE
  prepared core.submission_partition_state%ROWTYPE;
BEGIN
  IF NOT pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended('wrongform:submission-shadow', 0)) THEN
    RAISE EXCEPTION 'The response partition preparation is busy';
  END IF;
  IF core.submission_cutover_complete() THEN
    RETURN false;
  END IF;
  IF pg_catalog.to_regclass('core.submissions_previous') IS NOT NULL THEN
    RAISE EXCEPTION 'The previous response table already exists';
  END IF;
  LOCK TABLE ONLY core.submissions IN ACCESS EXCLUSIVE MODE NOWAIT;
  LOCK TABLE ONLY core.submissions_next IN ACCESS EXCLUSIVE MODE NOWAIT;
  LOCK TABLE ONLY core.submission_keys IN SHARE ROW EXCLUSIVE MODE NOWAIT;
  SELECT * INTO prepared FROM core.submission_partition_state WHERE singleton;
  IF NOT FOUND OR NOT prepared.copy_complete
    OR prepared.source_oid <> 'core.submissions'::regclass::oid::text
    OR prepared.shadow_oid <> 'core.submissions_next'::regclass::oid::text THEN
    RAISE EXCEPTION 'The response tables differ from the prepared copy';
  END IF;
  IF NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_trigger WHERE tgrelid = 'core.submissions'::regclass
        AND tgname = 'submission_partition_copy' AND tgenabled = 'O' AND tgfoid = 'core.sync_submission_partition()'::regprocedure
    )
    OR NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_trigger WHERE tgrelid = 'core.submissions'::regclass
        AND tgname = 'submission_identity' AND tgenabled = 'O' AND tgfoid = 'core.sync_submission_key()'::regprocedure
    )
    OR EXISTS (SELECT FROM pg_catalog.pg_depend WHERE refobjid = 'core.submissions'::regclass
      AND refclassid = 'pg_catalog.pg_class'::regclass AND classid = 'pg_catalog.pg_rewrite'::regclass)
    OR EXISTS (SELECT FROM core.submissions_next_other) THEN
    RAISE EXCEPTION 'The response partitions are not ready to switch';
  END IF;
  PERFORM core.drop_legacy_submission_references();
  ALTER TABLE core.submissions_next DETACH PARTITION core.submissions_next_other;
  DROP TRIGGER submission_partition_copy ON core.submissions;
  DROP TRIGGER submission_identity ON core.submissions;
  DROP TRIGGER submissions_erase_anonymized_insights ON core.submissions;
  ALTER TABLE core.submissions RENAME TO submissions_previous;
  ALTER TABLE core.submissions_next RENAME TO submissions;
  REVOKE ALL ON core.submissions_previous FROM PUBLIC, wrongform_app;
  REVOKE UPDATE (status, assignee_id, tags, updated_at, "values", deleted_at, encrypted_values, key_version, protected_email_hashes, respondent_email)
    ON core.submissions_previous FROM PUBLIC, wrongform_app;
  IF pg_catalog.has_any_column_privilege('wrongform_app', 'core.submissions_previous', 'SELECT,INSERT,UPDATE,REFERENCES') THEN
    RAISE EXCEPTION 'The application role still holds privileges on the previous response table';
  END IF;
  GRANT SELECT, INSERT ON core.submissions TO wrongform_app;
  GRANT UPDATE (status, assignee_id, tags, updated_at, "values", deleted_at, encrypted_values, key_version, protected_email_hashes, respondent_email)
    ON core.submissions TO wrongform_app;

  CREATE TRIGGER submission_partition_keep_id BEFORE UPDATE OF id ON core.submissions
    FOR EACH ROW EXECUTE FUNCTION core.keep_partitioned_row_identity();
  CREATE TRIGGER submissions_content_revision BEFORE UPDATE ON core.submissions
    FOR EACH ROW EXECUTE FUNCTION core.bump_submission_revisions();
  CREATE TRIGGER submissions_clear_anonymized_receipt_recipient BEFORE UPDATE OF anonymized_at ON core.submissions
    FOR EACH ROW EXECUTE FUNCTION core.clear_anonymized_receipt_recipient();
  CREATE TRIGGER submissions_clear_anonymized_protected_email_hashes BEFORE UPDATE OF anonymized_at ON core.submissions
    FOR EACH ROW EXECUTE FUNCTION core.clear_anonymized_protected_email_hashes();
  CREATE TRIGGER submission_partition_insert AFTER INSERT ON core.submissions REFERENCING NEW TABLE AS submission_new
    FOR EACH STATEMENT EXECUTE FUNCTION core.sync_partitioned_submission();
  CREATE TRIGGER submission_partition_update AFTER UPDATE ON core.submissions REFERENCING OLD TABLE AS submission_old NEW TABLE AS submission_new
    FOR EACH STATEMENT EXECUTE FUNCTION core.sync_partitioned_submission();
  CREATE TRIGGER submission_partition_delete AFTER DELETE ON core.submissions REFERENCING OLD TABLE AS submission_old
    FOR EACH STATEMENT EXECUTE FUNCTION core.sync_partitioned_submission();
  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION core.sync_partitioned_submission(), core.submission_cutover_complete(),
  core.drop_legacy_submission_references(), core.cutover_submissions() FROM PUBLIC, wrongform_app;

RESET ROLE;
