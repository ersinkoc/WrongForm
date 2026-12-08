SET LOCAL ROLE wrongform_platform;

CREATE FUNCTION core.sync_audit_previous() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $$
BEGIN
  INSERT INTO core.audit_log_previous (
    id, tenant_id, seq, occurred_at, actor, action, subject_type, subject_id, data, ip, prev_hash, hash, source_event_id
  )
  SELECT id, tenant_id, seq, occurred_at, actor, action, subject_type, subject_id, data, ip, prev_hash, hash, source_event_id
  FROM audit_previous_inserted;
  RETURN NULL;
END;
$$;

CREATE FUNCTION core.audit_cutover_complete() RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog
AS $$
  SELECT EXISTS (
    SELECT 1 FROM core.audit_partition_state WHERE singleton AND copy_complete
      AND source_oid = pg_catalog.to_regclass('core.audit_log_previous')::oid::text
      AND shadow_oid = pg_catalog.to_regclass('core.audit_log')::oid::text
      AND EXISTS (
        SELECT 1 FROM pg_catalog.pg_trigger WHERE tgrelid = pg_catalog.to_regclass('core.audit_log')
          AND tgname = 'audit_log_previous_copy' AND tgenabled = 'O'
          AND tgfoid = 'core.sync_audit_previous()'::regprocedure
      )
  )
$$;

CREATE FUNCTION core.cutover_audit() RETURNS boolean
LANGUAGE plpgsql SET search_path = pg_catalog
AS $cutover$
DECLARE
  prepared core.audit_partition_state%ROWTYPE;
BEGIN
  IF NOT pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended('wrongform:audit-shadow', 0)) THEN
    RAISE EXCEPTION 'The audit preparation is busy';
  END IF;
  IF core.audit_cutover_complete() THEN
    RETURN false;
  END IF;
  IF pg_catalog.to_regclass('core.audit_log_previous') IS NOT NULL THEN
    RAISE EXCEPTION 'The previous audit log already exists';
  END IF;
  LOCK TABLE ONLY core.audit_log IN ACCESS EXCLUSIVE MODE NOWAIT;
  LOCK TABLE ONLY core.audit_log_next IN ACCESS EXCLUSIVE MODE NOWAIT;
  SELECT * INTO prepared FROM core.audit_partition_state WHERE singleton;
  IF NOT FOUND OR NOT prepared.copy_complete
    OR prepared.source_oid <> 'core.audit_log'::regclass::oid::text
    OR prepared.shadow_oid <> 'core.audit_log_next'::regclass::oid::text THEN
    RAISE EXCEPTION 'The audit tables differ from the prepared copy';
  END IF;
  IF NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_trigger WHERE tgrelid = 'core.audit_log'::regclass
        AND tgname = 'audit_log_partition_copy' AND tgenabled = 'O' AND tgfoid = 'core.sync_audit_partition()'::regprocedure
    )
    OR NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_trigger WHERE tgrelid = 'core.audit_log'::regclass
        AND tgname = 'audit_log_chain' AND tgenabled = 'O' AND tgfoid = 'core.capture_audit_chain()'::regprocedure
    )
    OR NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_trigger WHERE tgrelid = 'core.audit_log'::regclass
        AND tgname = 'audit_log_event_identity' AND tgenabled = 'O' AND tgfoid = 'core.capture_audit_log_event_key()'::regprocedure
    )
    OR EXISTS (SELECT FROM pg_catalog.pg_constraint WHERE confrelid = 'core.audit_log'::regclass AND contype = 'f')
    OR EXISTS (SELECT FROM pg_catalog.pg_depend WHERE refobjid = 'core.audit_log'::regclass
      AND refclassid = 'pg_catalog.pg_class'::regclass AND classid = 'pg_catalog.pg_rewrite'::regclass)
    OR EXISTS (
      SELECT FROM pg_catalog.pg_inherits child WHERE child.inhparent = 'core.audit_log_next'::regclass
        AND NOT EXISTS (SELECT FROM pg_catalog.pg_trigger guard WHERE guard.tgrelid = child.inhrelid
          AND guard.tgname = 'audit_partition_append_only' AND guard.tgtype = 58 AND guard.tgenabled = 'O'
          AND guard.tgfoid = 'core.reject_audit_change()'::regprocedure)
    )
    OR EXISTS (SELECT FROM core.audit_log_next_other) THEN
    RAISE EXCEPTION 'The audit partitions are not ready to switch';
  END IF;

  ALTER TABLE core.audit_log_next DETACH PARTITION core.audit_log_next_other;
  DROP TRIGGER audit_log_partition_copy ON core.audit_log;
  DROP TRIGGER audit_log_chain ON core.audit_log;
  DROP TRIGGER audit_log_event_identity ON core.audit_log;
  ALTER TABLE core.audit_log RENAME TO audit_log_previous;
  ALTER TABLE core.audit_log_next RENAME TO audit_log;
  REVOKE ALL ON core.audit_log_previous FROM PUBLIC, wrongform_app;
  GRANT SELECT, INSERT ON core.audit_log TO wrongform_app;

  CREATE FUNCTION core.audit_chain_payload(entry core.audit_log) RETURNS text
  LANGUAGE sql IMMUTABLE STRICT SET search_path = pg_catalog
  AS $payload$
    SELECT jsonb_build_array(
      entry.id, entry.tenant_id, entry.seq::text, extract(epoch FROM entry.occurred_at)::text,
      entry.actor, entry.action, entry.subject_type, entry.subject_id, entry.data, entry.ip::text, entry.source_event_id
    )::text
  $payload$;

  CREATE FUNCTION core.audit_chain_hash(entry core.audit_log, prior_hash text) RETURNS text
  LANGUAGE sql IMMUTABLE STRICT SET search_path = pg_catalog
  AS $hash$
    SELECT encode(sha256(decode(prior_hash, 'hex') || convert_to(core.audit_chain_payload(entry), 'UTF8')), 'hex')
  $hash$;

  CREATE FUNCTION core.append_audit_chain(entry core.audit_log) RETURNS void
  LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog
  AS $append$
  DECLARE
    prior_seq bigint;
    prior_hash text;
  BEGIN
    PERFORM pg_advisory_xact_lock(hashtextextended('wrongform-audit:' || COALESCE(entry.tenant_id, 'platform'), 0));
    SELECT seq, hash INTO prior_seq, prior_hash
    FROM core.audit_chain WHERE tenant_key = COALESCE(entry.tenant_id, '') ORDER BY seq DESC LIMIT 1;
    IF prior_seq >= entry.seq THEN
      RAISE EXCEPTION 'Audit sequence must increase within its scope' USING ERRCODE = '55000';
    END IF;
    prior_hash := COALESCE(prior_hash, core.audit_chain_seed(entry.tenant_id));
    INSERT INTO core.audit_chain (tenant_id, seq, previous_hash, hash)
    VALUES (entry.tenant_id, entry.seq, prior_hash, core.audit_chain_hash(entry, prior_hash));
  END;
  $append$;

  CREATE OR REPLACE FUNCTION core.capture_audit_chain() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
  AS $capture$
  DECLARE
    entry core.audit_log;
  BEGIN
    FOR entry IN SELECT * FROM audit_inserted ORDER BY tenant_id NULLS FIRST, seq LOOP
      PERFORM core.append_audit_chain(entry);
    END LOOP;
    RETURN NULL;
  END;
  $capture$;

  CREATE OR REPLACE FUNCTION core.audit_chain_first_problem(scope_id text, from_seq bigint, to_seq bigint) RETURNS bigint
  LANGUAGE sql STABLE SET search_path = pg_catalog
  AS $verify$
    WITH scoped_log AS (
      SELECT entry.id, entry.seq, entry AS row_value FROM core.audit_log entry
      WHERE entry.tenant_id IS NOT DISTINCT FROM scope_id
        AND (from_seq IS NULL OR entry.seq >= from_seq) AND (to_seq IS NULL OR entry.seq <= to_seq)
    ), scoped_chain AS (
      SELECT seq, previous_hash, hash, lag(hash) OVER (ORDER BY seq) AS predecessor
      FROM core.audit_chain
      WHERE tenant_key = COALESCE(scope_id, '') AND tenant_id IS NOT DISTINCT FROM scope_id
        AND (from_seq IS NULL OR seq >= from_seq) AND (to_seq IS NULL OR seq <= to_seq)
    ), anchor AS (
      SELECT COALESCE((
        SELECT hash FROM core.audit_chain
        WHERE tenant_key = COALESCE(scope_id, '') AND tenant_id IS NOT DISTINCT FROM scope_id AND seq < from_seq
        ORDER BY seq DESC LIMIT 1
      ), core.audit_chain_seed(scope_id)) AS hash
    )
    SELECT min(COALESCE(a.seq, c.seq))
    FROM (scoped_log a FULL JOIN scoped_chain c ON c.seq = a.seq) CROSS JOIN anchor
    WHERE a.id IS NULL OR c.hash IS NULL
      OR c.previous_hash IS DISTINCT FROM COALESCE(c.predecessor, anchor.hash)
      OR c.hash IS DISTINCT FROM core.audit_chain_hash(a.row_value, c.previous_hash)
  $verify$;

  REVOKE ALL ON FUNCTION core.audit_chain_payload(core.audit_log), core.audit_chain_hash(core.audit_log, text),
    core.append_audit_chain(core.audit_log) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION core.audit_chain_payload(core.audit_log), core.audit_chain_hash(core.audit_log, text) TO wrongform_app;

  CREATE TRIGGER audit_log_event_identity AFTER INSERT ON core.audit_log
    FOR EACH ROW EXECUTE FUNCTION core.capture_audit_log_event_key();
  CREATE TRIGGER audit_log_chain AFTER INSERT ON core.audit_log REFERENCING NEW TABLE AS audit_inserted
    FOR EACH STATEMENT EXECUTE FUNCTION core.capture_audit_chain();
  CREATE TRIGGER audit_log_previous_copy AFTER INSERT ON core.audit_log REFERENCING NEW TABLE AS audit_previous_inserted
    FOR EACH STATEMENT EXECUTE FUNCTION core.sync_audit_previous();
  RETURN true;
END;
$cutover$;

REVOKE ALL ON FUNCTION core.sync_audit_previous(), core.audit_cutover_complete(), core.cutover_audit() FROM PUBLIC, wrongform_app;

RESET ROLE;
