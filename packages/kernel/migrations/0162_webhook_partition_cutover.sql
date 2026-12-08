SET LOCAL ROLE wrongform_platform;

CREATE FUNCTION core.keep_partitioned_row_identity() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog
AS $$
BEGIN
  IF OLD.id IS DISTINCT FROM NEW.id THEN
    RAISE EXCEPTION 'A partitioned record keeps its identity' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION core.sync_partitioned_webhook_delivery() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO core.webhook_delivery_keys (id, tenant_id, webhook_id, event_id, created_at, replay_of)
      SELECT id, tenant_id, webhook_id, event_id, created_at, replay_of FROM webhook_new ORDER BY id;
  ELSIF TG_OP = 'UPDATE' THEN
    UPDATE core.webhook_delivery_keys key SET tenant_id = n.tenant_id, webhook_id = n.webhook_id,
      event_id = n.event_id, created_at = n.created_at, replay_of = n.replay_of
    FROM webhook_new n JOIN webhook_old o USING (id)
    WHERE key.id = o.id AND key.tenant_id = o.tenant_id
      AND (o.tenant_id, o.webhook_id, o.event_id, o.created_at, o.replay_of)
        IS DISTINCT FROM (n.tenant_id, n.webhook_id, n.event_id, n.created_at, n.replay_of);
  ELSE
    DELETE FROM core.webhook_delivery_keys key USING webhook_old o
      WHERE key.id = o.id AND key.tenant_id = o.tenant_id;
  END IF;

  IF TG_OP IN ('UPDATE', 'DELETE') THEN
    DELETE FROM core.webhook_deliveries_previous previous USING webhook_old o
      WHERE previous.id = o.id AND previous.tenant_id = o.tenant_id;
  END IF;
  IF TG_OP IN ('INSERT', 'UPDATE') THEN
    INSERT INTO core.webhook_deliveries_previous SELECT n.* FROM webhook_new n ORDER BY n.id;
  END IF;
  RETURN NULL;
END;
$$;

CREATE FUNCTION core.webhook_cutover_complete() RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog
AS $$
  SELECT EXISTS (
    SELECT 1 FROM core.webhook_partition_state WHERE singleton AND copy_complete
      AND source_oid = pg_catalog.to_regclass('core.webhook_deliveries_previous')::oid::text
      AND shadow_oid = pg_catalog.to_regclass('core.webhook_deliveries')::oid::text
      AND 3 = (
        SELECT count(*) FROM pg_catalog.pg_trigger WHERE tgrelid = pg_catalog.to_regclass('core.webhook_deliveries')
          AND tgname IN ('webhook_partition_insert', 'webhook_partition_update', 'webhook_partition_delete') AND tgenabled = 'O'
          AND tgfoid = 'core.sync_partitioned_webhook_delivery()'::regprocedure
      )
  )
$$;

CREATE FUNCTION core.webhook_registry_references_verified() RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog
AS $$
  SELECT count(*) = 2
  FROM (VALUES
    ('core.webhook_delivery_attempts'::regclass, 'webhook_attempts_delivery_key_fkey', 'delivery_id'),
    ('core.webhook_delivery_keys'::regclass, 'webhook_delivery_keys_replay_fkey', 'replay_of')
  ) expected(relation, name, reference_column)
  JOIN pg_catalog.pg_constraint c ON c.conrelid = expected.relation AND c.conname = expected.name
  WHERE c.contype = 'f' AND c.conparentid = 0 AND c.convalidated AND NOT c.condeferrable
    AND c.confupdtype = 'a' AND c.confdeltype = 'a' AND c.confmatchtype = 's'
    AND c.confrelid = 'core.webhook_delivery_keys'::regclass
    AND ARRAY(SELECT attr.attname FROM unnest(c.conkey) WITH ORDINALITY AS key(number, position)
      JOIN pg_catalog.pg_attribute attr ON attr.attrelid = c.conrelid AND attr.attnum = key.number ORDER BY key.position)
      = ARRAY['tenant_id', expected.reference_column]::name[]
    AND ARRAY(SELECT attr.attname FROM unnest(c.confkey) WITH ORDINALITY AS key(number, position)
      JOIN pg_catalog.pg_attribute attr ON attr.attrelid = c.confrelid AND attr.attnum = key.number ORDER BY key.position)
      = ARRAY['tenant_id', 'id']::name[]
$$;

CREATE FUNCTION core.cutover_webhooks() RETURNS boolean
LANGUAGE plpgsql SET search_path = pg_catalog
AS $$
DECLARE
  prepared core.webhook_partition_state%ROWTYPE;
BEGIN
  IF NOT pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended('wrongform:webhook-shadow', 0)) THEN
    RAISE EXCEPTION 'The webhook preparation is busy';
  END IF;
  IF core.webhook_cutover_complete() THEN
    RETURN false;
  END IF;
  IF pg_catalog.to_regclass('core.webhook_deliveries_previous') IS NOT NULL THEN
    RAISE EXCEPTION 'The previous webhook delivery table already exists';
  END IF;
  LOCK TABLE ONLY core.webhook_deliveries IN ACCESS EXCLUSIVE MODE NOWAIT;
  LOCK TABLE ONLY core.webhook_deliveries_next IN ACCESS EXCLUSIVE MODE NOWAIT;
  LOCK TABLE ONLY core.webhook_delivery_attempts IN ACCESS EXCLUSIVE MODE NOWAIT;
  LOCK TABLE ONLY core.webhook_delivery_keys IN SHARE ROW EXCLUSIVE MODE NOWAIT;
  SELECT * INTO prepared FROM core.webhook_partition_state WHERE singleton;
  IF NOT FOUND OR NOT prepared.copy_complete
    OR prepared.source_oid <> 'core.webhook_deliveries'::regclass::oid::text
    OR prepared.shadow_oid <> 'core.webhook_deliveries_next'::regclass::oid::text THEN
    RAISE EXCEPTION 'The webhook delivery tables differ from the prepared copy';
  END IF;
  IF NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_trigger WHERE tgrelid = 'core.webhook_deliveries'::regclass
        AND tgname = 'webhook_partition_copy' AND tgenabled = 'O' AND tgfoid = 'core.sync_webhook_partition()'::regprocedure
    )
    OR NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_trigger WHERE tgrelid = 'core.webhook_deliveries'::regclass
        AND tgname = 'webhook_delivery_identity' AND tgenabled = 'O' AND tgfoid = 'core.sync_webhook_delivery_key()'::regprocedure
    )
    OR 2 <> (SELECT count(*) FROM pg_catalog.pg_constraint
      WHERE confrelid = 'core.webhook_deliveries'::regclass AND contype = 'f' AND conparentid = 0)
    OR NOT core.webhook_registry_references_verified()
    OR EXISTS (SELECT FROM pg_catalog.pg_depend WHERE refobjid = 'core.webhook_deliveries'::regclass
      AND refclassid = 'pg_catalog.pg_class'::regclass AND classid = 'pg_catalog.pg_rewrite'::regclass)
    OR EXISTS (SELECT FROM core.webhook_deliveries_next_other) THEN
    RAISE EXCEPTION 'The webhook delivery partitions are not ready to switch';
  END IF;

  ALTER TABLE core.webhook_delivery_attempts DROP CONSTRAINT webhook_attempts_delivery_fkey;
  ALTER TABLE core.webhook_deliveries DROP CONSTRAINT webhook_deliveries_source_fkey;
  ALTER TABLE core.webhook_deliveries_next DETACH PARTITION core.webhook_deliveries_next_other;
  DROP TRIGGER webhook_partition_copy ON core.webhook_deliveries;
  DROP TRIGGER webhook_delivery_identity ON core.webhook_deliveries;
  ALTER TABLE core.webhook_deliveries RENAME TO webhook_deliveries_previous;
  ALTER TABLE core.webhook_deliveries_next RENAME TO webhook_deliveries;
  REVOKE ALL ON core.webhook_deliveries_previous FROM PUBLIC, wrongform_app;
  REVOKE UPDATE (attempt_count, prepared_payload, next_attempt_at, enqueued_at, status)
    ON core.webhook_deliveries_previous FROM PUBLIC, wrongform_app;
  GRANT SELECT, INSERT ON core.webhook_deliveries TO wrongform_app;
  GRANT UPDATE (attempt_count, prepared_payload, next_attempt_at, enqueued_at, status) ON core.webhook_deliveries TO wrongform_app;

  CREATE TRIGGER webhook_partition_keep_id BEFORE UPDATE OF id ON core.webhook_deliveries
    FOR EACH ROW EXECUTE FUNCTION core.keep_partitioned_row_identity();
  CREATE TRIGGER webhook_partition_insert AFTER INSERT ON core.webhook_deliveries REFERENCING NEW TABLE AS webhook_new
    FOR EACH STATEMENT EXECUTE FUNCTION core.sync_partitioned_webhook_delivery();
  CREATE TRIGGER webhook_partition_update AFTER UPDATE ON core.webhook_deliveries REFERENCING OLD TABLE AS webhook_old NEW TABLE AS webhook_new
    FOR EACH STATEMENT EXECUTE FUNCTION core.sync_partitioned_webhook_delivery();
  CREATE TRIGGER webhook_partition_delete AFTER DELETE ON core.webhook_deliveries REFERENCING OLD TABLE AS webhook_old
    FOR EACH STATEMENT EXECUTE FUNCTION core.sync_partitioned_webhook_delivery();
  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION core.keep_partitioned_row_identity(), core.sync_partitioned_webhook_delivery(), core.webhook_cutover_complete(),
  core.webhook_registry_references_verified(), core.cutover_webhooks() FROM PUBLIC, wrongform_app;

RESET ROLE;
