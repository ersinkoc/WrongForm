SET LOCAL ROLE wrongform_platform;

CREATE TABLE core.audit_chain (
  tenant_id text,
  tenant_key text GENERATED ALWAYS AS (COALESCE(tenant_id, '')) STORED,
  seq bigint NOT NULL,
  previous_hash text NOT NULL CHECK (previous_hash ~ '^[0-9a-f]{64}$'),
  hash text NOT NULL CHECK (hash ~ '^[0-9a-f]{64}$'),
  PRIMARY KEY (tenant_key, seq)
);

ALTER TABLE core.audit_chain ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.audit_chain FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON core.audit_chain
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

CREATE TRIGGER audit_chain_append_only
  BEFORE UPDATE OR DELETE OR TRUNCATE ON core.audit_chain
  FOR EACH STATEMENT EXECUTE FUNCTION core.reject_audit_change();

GRANT SELECT ON core.audit_chain TO wrongform_app;

CREATE FUNCTION core.audit_chain_seed(scope_id text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog
AS $$
  SELECT encode(sha256(convert_to('wrongform-audit:' || COALESCE(scope_id, 'platform'), 'UTF8')), 'hex')
$$;

CREATE FUNCTION core.audit_chain_hash(entry core.audit_log, prior_hash text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT SET search_path = pg_catalog
AS $$
  SELECT encode(sha256(decode(prior_hash, 'hex') || convert_to(jsonb_build_array(
    entry.id, entry.tenant_id, entry.seq::text, extract(epoch FROM entry.occurred_at)::text,
    entry.actor, entry.action, entry.subject_type, entry.subject_id, entry.data, entry.ip::text, entry.source_event_id
  )::text, 'UTF8')), 'hex')
$$;

CREATE FUNCTION core.append_audit_chain(entry core.audit_log) RETURNS void
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog
AS $$
DECLARE
  prior_seq bigint;
  prior_hash text;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('wrongform-audit:' || COALESCE(entry.tenant_id, 'platform'), 0));
  SELECT seq, hash INTO prior_seq, prior_hash
  FROM core.audit_chain
  WHERE tenant_key = COALESCE(entry.tenant_id, '')
  ORDER BY seq DESC
  LIMIT 1;

  IF prior_seq >= entry.seq THEN
    RAISE EXCEPTION 'Audit sequence must increase within its scope' USING ERRCODE = '55000';
  END IF;

  prior_hash := COALESCE(prior_hash, core.audit_chain_seed(entry.tenant_id));
  INSERT INTO core.audit_chain (tenant_id, seq, previous_hash, hash)
  VALUES (entry.tenant_id, entry.seq, prior_hash, core.audit_chain_hash(entry, prior_hash));
END
$$;

CREATE FUNCTION core.capture_audit_chain() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $$
DECLARE
  entry core.audit_log;
BEGIN
  FOR entry IN SELECT * FROM audit_inserted ORDER BY tenant_id NULLS FIRST, seq LOOP
    PERFORM core.append_audit_chain(entry);
  END LOOP;
  RETURN NULL;
END
$$;

LOCK TABLE core.audit_log IN SHARE ROW EXCLUSIVE MODE;

DO $$
DECLARE
  entry core.audit_log;
BEGIN
  FOR entry IN SELECT * FROM core.audit_log ORDER BY tenant_id NULLS FIRST, seq LOOP
    PERFORM core.append_audit_chain(entry);
  END LOOP;
END
$$;

CREATE TRIGGER audit_log_chain
  AFTER INSERT ON core.audit_log REFERENCING NEW TABLE AS audit_inserted
  FOR EACH STATEMENT EXECUTE FUNCTION core.capture_audit_chain();

CREATE FUNCTION core.audit_chain_first_problem(scope_id text) RETURNS bigint
LANGUAGE sql STABLE SET search_path = pg_catalog
AS $$
  WITH scoped_log AS (
    SELECT * FROM core.audit_log WHERE tenant_id IS NOT DISTINCT FROM scope_id
  ), scoped_chain AS (
    SELECT seq, previous_hash, hash, lag(hash) OVER (ORDER BY seq) AS predecessor
    FROM core.audit_chain
    WHERE tenant_key = COALESCE(scope_id, '') AND tenant_id IS NOT DISTINCT FROM scope_id
  )
  SELECT min(COALESCE(a.seq, c.seq))
  FROM scoped_log a FULL JOIN scoped_chain c ON c.seq = a.seq
  WHERE a.id IS NULL OR c.hash IS NULL
    OR c.previous_hash IS DISTINCT FROM COALESCE(c.predecessor, core.audit_chain_seed(scope_id))
    OR c.hash IS DISTINCT FROM core.audit_chain_hash(a, c.previous_hash)
$$;

REVOKE ALL ON FUNCTION core.audit_chain_seed(text), core.audit_chain_hash(core.audit_log, text),
  core.append_audit_chain(core.audit_log), core.capture_audit_chain(), core.audit_chain_first_problem(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION core.audit_chain_seed(text), core.audit_chain_hash(core.audit_log, text),
  core.audit_chain_first_problem(text) TO wrongform_app;

RESET ROLE;
