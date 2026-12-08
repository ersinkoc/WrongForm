SET LOCAL ROLE wrongform_platform;

CREATE FUNCTION core.audit_chain_payload(entry core.audit_log) RETURNS text
LANGUAGE sql IMMUTABLE STRICT SET search_path = pg_catalog
AS $$
  SELECT jsonb_build_array(
    entry.id, entry.tenant_id, entry.seq::text, extract(epoch FROM entry.occurred_at)::text,
    entry.actor, entry.action, entry.subject_type, entry.subject_id, entry.data, entry.ip::text, entry.source_event_id
  )::text
$$;

CREATE OR REPLACE FUNCTION core.audit_chain_hash(entry core.audit_log, prior_hash text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT SET search_path = pg_catalog
AS $$
  SELECT encode(sha256(decode(prior_hash, 'hex') || convert_to(core.audit_chain_payload(entry), 'UTF8')), 'hex')
$$;

REVOKE ALL ON FUNCTION core.audit_chain_payload(core.audit_log) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION core.audit_chain_payload(core.audit_log) TO wrongform_app;

RESET ROLE;
