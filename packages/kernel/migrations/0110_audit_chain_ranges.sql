SET LOCAL ROLE wrongform_platform;

CREATE FUNCTION core.audit_chain_first_problem(scope_id text, from_seq bigint, to_seq bigint) RETURNS bigint
LANGUAGE sql STABLE SET search_path = pg_catalog
AS $$
  WITH scoped_log AS (
    SELECT * FROM core.audit_log
    WHERE tenant_id IS NOT DISTINCT FROM scope_id
      AND (from_seq IS NULL OR seq >= from_seq) AND (to_seq IS NULL OR seq <= to_seq)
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
    OR c.hash IS DISTINCT FROM core.audit_chain_hash(a, c.previous_hash)
$$;

CREATE OR REPLACE FUNCTION core.audit_chain_first_problem(scope_id text) RETURNS bigint
LANGUAGE sql STABLE SET search_path = pg_catalog
AS $$
  SELECT core.audit_chain_first_problem(scope_id, NULL, NULL)
$$;

REVOKE ALL ON FUNCTION core.audit_chain_first_problem(text, bigint, bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION core.audit_chain_first_problem(text, bigint, bigint) TO wrongform_app;

RESET ROLE;
