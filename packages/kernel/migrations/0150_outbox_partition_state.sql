SET LOCAL ROLE wrongform_platform;

CREATE TABLE core.outbox_partition_state (
  singleton boolean PRIMARY KEY CHECK (singleton),
  source_oid text NOT NULL,
  shadow_oid text NOT NULL,
  last_event_id text,
  copy_complete boolean NOT NULL DEFAULT false,
  started_at timestamptz NOT NULL DEFAULT now()
);

REVOKE ALL ON core.outbox_partition_state FROM PUBLIC, wrongform_app;

CREATE FUNCTION core.sync_outbox_partition() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $$
BEGIN
  IF TG_OP = 'DELETE' OR (TG_OP = 'UPDATE' AND (OLD.id, OLD.occurred_at) IS DISTINCT FROM (NEW.id, NEW.occurred_at)) THEN
    DELETE FROM core.outbox_next
      WHERE id = OLD.id AND occurred_at = OLD.occurred_at AND tenant_id IS NOT DISTINCT FROM OLD.tenant_id;
  END IF;
  IF TG_OP IN ('UPDATE', 'INSERT') THEN
    INSERT INTO core.outbox_next (id, tenant_id, type, version, payload, occurred_at, dispatched_at)
    VALUES (NEW.id, NEW.tenant_id, NEW.type, NEW.version, NEW.payload, NEW.occurred_at, NEW.dispatched_at)
    ON CONFLICT (id, occurred_at) DO UPDATE SET tenant_id = EXCLUDED.tenant_id, type = EXCLUDED.type,
      version = EXCLUDED.version, payload = EXCLUDED.payload, dispatched_at = EXCLUDED.dispatched_at;
  END IF;
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION core.sync_outbox_partition() FROM PUBLIC, wrongform_app;

RESET ROLE;
