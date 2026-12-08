SET LOCAL ROLE wrongform_platform;

CREATE FUNCTION core.sync_previous_submission_events() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $$
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE') THEN
    DELETE FROM core.submission_events_previous WHERE tenant_id = OLD.tenant_id AND id = OLD.id AND created_at = OLD.created_at;
  END IF;
  IF TG_OP IN ('UPDATE', 'INSERT') THEN
    INSERT INTO core.submission_events_previous (id, tenant_id, submission_id, type, actor, data, created_at)
    VALUES (NEW.id, NEW.tenant_id, NEW.submission_id, NEW.type, NEW.actor, NEW.data, NEW.created_at);
  END IF;
  RETURN NULL;
END;
$$;

CREATE FUNCTION core.submission_event_cutover_complete() RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog
AS $$
  SELECT EXISTS (
    SELECT FROM core.submission_event_partition_state state
    JOIN pg_catalog.pg_class active ON active.oid = pg_catalog.to_regclass('core.submission_events')
    JOIN pg_catalog.pg_class previous ON previous.oid = pg_catalog.to_regclass('core.submission_events_previous')
    WHERE state.singleton AND state.copy_complete AND state.source_oid = previous.oid::text AND state.shadow_oid = active.oid::text
      AND active.relkind = 'p' AND active.relrowsecurity AND active.relforcerowsecurity
      AND previous.relkind = 'r' AND previous.relrowsecurity AND previous.relforcerowsecurity
      AND EXISTS (SELECT FROM pg_catalog.pg_trigger WHERE tgrelid = active.oid AND tgname = 'submission_event_previous_copy'
        AND tgenabled = 'O' AND tgfoid = 'core.sync_previous_submission_events()'::regprocedure)
  )
$$;

CREATE FUNCTION core.cutover_submission_events() RETURNS boolean
LANGUAGE plpgsql SET search_path = pg_catalog
AS $$
DECLARE
  prepared core.submission_event_partition_state%ROWTYPE;
BEGIN
  IF NOT pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended('wrongform:submission-event-shadow', 0)) THEN
    RAISE EXCEPTION 'The submission event preparation is busy';
  END IF;
  IF core.submission_event_cutover_complete() THEN
    RETURN false;
  END IF;
  IF pg_catalog.to_regclass('core.submission_events_previous') IS NOT NULL THEN
    RAISE EXCEPTION 'The previous submission event table already exists';
  END IF;
  LOCK TABLE ONLY core.submission_events IN ACCESS EXCLUSIVE MODE NOWAIT;
  LOCK TABLE ONLY core.submission_events_next IN ACCESS EXCLUSIVE MODE NOWAIT;
  SELECT * INTO prepared FROM core.submission_event_partition_state WHERE singleton;
  IF NOT FOUND OR NOT prepared.copy_complete
    OR prepared.source_oid <> 'core.submission_events'::regclass::oid::text
    OR prepared.shadow_oid <> 'core.submission_events_next'::regclass::oid::text THEN
    RAISE EXCEPTION 'The submission event tables differ from the prepared copy';
  END IF;
  IF NOT EXISTS (SELECT FROM pg_catalog.pg_trigger WHERE tgrelid = 'core.submission_events'::regclass
      AND tgname = 'submission_event_partition_copy' AND tgenabled = 'O' AND tgfoid = 'core.sync_submission_event_partition()'::regprocedure)
    OR NOT EXISTS (SELECT FROM pg_catalog.pg_constraint WHERE conrelid = 'core.submission_events_next'::regclass
      AND conname = 'submission_events_next_submission_fkey' AND contype = 'f' AND convalidated AND confrelid = 'core.submissions'::regclass)
    OR EXISTS (SELECT FROM pg_catalog.pg_constraint WHERE confrelid = 'core.submission_events'::regclass AND contype = 'f')
    OR EXISTS (SELECT FROM pg_catalog.pg_depend WHERE refobjid = 'core.submission_events'::regclass
      AND refclassid = 'pg_catalog.pg_class'::regclass AND classid = 'pg_catalog.pg_rewrite'::regclass)
    OR EXISTS (SELECT FROM core.submission_events_next_other) THEN
    RAISE EXCEPTION 'The submission event partitions are not ready to switch';
  END IF;

  ALTER TABLE core.submission_events_next DETACH PARTITION core.submission_events_next_other;
  DROP TRIGGER submission_event_partition_copy ON core.submission_events;
  DROP TRIGGER submission_event_identity ON core.submission_events;
  ALTER TABLE core.submission_events RENAME TO submission_events_previous;
  ALTER TABLE core.submission_events_next RENAME TO submission_events;
  REVOKE ALL ON core.submission_events_previous FROM PUBLIC, wrongform_app;
  GRANT SELECT, INSERT ON core.submission_events TO wrongform_app;

  CREATE TRIGGER submission_event_identity
    AFTER INSERT OR UPDATE OF id, tenant_id, created_at OR DELETE ON core.submission_events
    FOR EACH ROW EXECUTE FUNCTION core.sync_submission_event_key();
  CREATE TRIGGER submission_event_previous_copy AFTER INSERT OR UPDATE OR DELETE ON core.submission_events
    FOR EACH ROW EXECUTE FUNCTION core.sync_previous_submission_events();
  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION core.sync_previous_submission_events() FROM PUBLIC, wrongform_app;
REVOKE ALL ON FUNCTION core.submission_event_cutover_complete() FROM PUBLIC, wrongform_app;
REVOKE ALL ON FUNCTION core.cutover_submission_events() FROM PUBLIC, wrongform_app;

RESET ROLE;
