SET LOCAL ROLE wrongform_platform;

CREATE FUNCTION core.sync_outbox_previous() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $$
BEGIN
  IF TG_OP = 'DELETE' OR (TG_OP = 'UPDATE' AND OLD.id IS DISTINCT FROM NEW.id) THEN
    DELETE FROM core.outbox_previous
      WHERE id = OLD.id AND occurred_at = OLD.occurred_at AND tenant_id IS NOT DISTINCT FROM OLD.tenant_id;
  END IF;
  IF TG_OP IN ('UPDATE', 'INSERT') THEN
    INSERT INTO core.outbox_previous (id, tenant_id, type, version, payload, occurred_at, dispatched_at)
    VALUES (NEW.id, NEW.tenant_id, NEW.type, NEW.version, NEW.payload, NEW.occurred_at, NEW.dispatched_at)
    ON CONFLICT (id) DO UPDATE SET tenant_id = EXCLUDED.tenant_id, type = EXCLUDED.type, version = EXCLUDED.version,
      payload = EXCLUDED.payload, occurred_at = EXCLUDED.occurred_at, dispatched_at = EXCLUDED.dispatched_at;
  END IF;
  RETURN NULL;
END;
$$;

CREATE FUNCTION core.outbox_cutover_complete() RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog
AS $$
  SELECT EXISTS (
    SELECT 1 FROM core.outbox_partition_state WHERE singleton AND copy_complete
      AND source_oid = pg_catalog.to_regclass('core.outbox_previous')::oid::text
      AND shadow_oid = pg_catalog.to_regclass('core.outbox')::oid::text
      AND EXISTS (
        SELECT 1 FROM pg_catalog.pg_trigger WHERE tgrelid = pg_catalog.to_regclass('core.outbox')
          AND tgname = 'outbox_previous_copy' AND tgenabled = 'O'
          AND tgfoid = 'core.sync_outbox_previous()'::regprocedure
      )
  )
$$;

CREATE FUNCTION core.cutover_outbox() RETURNS boolean
LANGUAGE plpgsql SET search_path = pg_catalog
AS $$
DECLARE
  prepared core.outbox_partition_state%ROWTYPE;
BEGIN
  IF NOT pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended('wrongform:outbox-shadow', 0)) THEN
    RAISE EXCEPTION 'The outbox preparation is busy';
  END IF;
  IF core.outbox_cutover_complete() THEN
    RETURN false;
  END IF;
  IF pg_catalog.to_regclass('core.outbox_previous') IS NOT NULL THEN
    RAISE EXCEPTION 'The previous outbox table already exists';
  END IF;
  LOCK TABLE ONLY core.outbox IN ACCESS EXCLUSIVE MODE NOWAIT;
  LOCK TABLE ONLY core.outbox_next IN ACCESS EXCLUSIVE MODE NOWAIT;
  SELECT * INTO prepared FROM core.outbox_partition_state WHERE singleton;
  IF NOT FOUND OR NOT prepared.copy_complete
    OR prepared.source_oid <> 'core.outbox'::regclass::oid::text
    OR prepared.shadow_oid <> 'core.outbox_next'::regclass::oid::text THEN
    RAISE EXCEPTION 'The outbox tables differ from the prepared copy';
  END IF;
  IF NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_trigger WHERE tgrelid = 'core.outbox'::regclass
        AND tgname = 'outbox_partition_copy' AND tgenabled = 'O' AND tgfoid = 'core.sync_outbox_partition()'::regprocedure
    )
    OR NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_trigger WHERE tgrelid = 'core.outbox'::regclass
        AND tgname = 'outbox_event_identity' AND tgenabled = 'O' AND tgfoid = 'core.sync_outbox_event_key()'::regprocedure
    )
    OR EXISTS (SELECT FROM pg_catalog.pg_constraint WHERE confrelid = 'core.outbox'::regclass AND contype = 'f')
    OR EXISTS (SELECT FROM pg_catalog.pg_depend WHERE refobjid = 'core.outbox'::regclass
      AND refclassid = 'pg_catalog.pg_class'::regclass AND classid = 'pg_catalog.pg_rewrite'::regclass)
    OR EXISTS (SELECT FROM core.outbox_next_other) THEN
    RAISE EXCEPTION 'The outbox partitions are not ready to switch';
  END IF;

  ALTER TABLE core.outbox_next DETACH PARTITION core.outbox_next_other;
  DROP TRIGGER outbox_partition_copy ON core.outbox;
  DROP TRIGGER outbox_event_identity ON core.outbox;
  ALTER TABLE core.outbox RENAME TO outbox_previous;
  ALTER TABLE core.outbox_next RENAME TO outbox;
  REVOKE ALL ON core.outbox_previous FROM PUBLIC, wrongform_app;
  GRANT SELECT, INSERT ON core.outbox TO wrongform_app;

  CREATE TRIGGER outbox_event_identity
    AFTER INSERT OR UPDATE OF id, tenant_id, occurred_at OR DELETE ON core.outbox
    FOR EACH ROW EXECUTE FUNCTION core.sync_outbox_event_key();
  CREATE TRIGGER outbox_previous_copy AFTER INSERT OR UPDATE OR DELETE ON core.outbox
    FOR EACH ROW EXECUTE FUNCTION core.sync_outbox_previous();
  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION core.sync_outbox_previous() FROM PUBLIC, wrongform_app;
REVOKE ALL ON FUNCTION core.outbox_cutover_complete() FROM PUBLIC, wrongform_app;
REVOKE ALL ON FUNCTION core.cutover_outbox() FROM PUBLIC, wrongform_app;

RESET ROLE;
