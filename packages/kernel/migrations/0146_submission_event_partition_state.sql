SET LOCAL ROLE wrongform_platform;

CREATE TABLE core.submission_event_partition_state (
  singleton boolean PRIMARY KEY CHECK (singleton),
  source_oid text NOT NULL,
  shadow_oid text NOT NULL,
  last_event_id text,
  copy_complete boolean NOT NULL DEFAULT false,
  started_at timestamptz NOT NULL DEFAULT now()
);

REVOKE ALL ON core.submission_event_partition_state FROM PUBLIC, wrongform_app;

CREATE FUNCTION core.sync_submission_event_partition() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $$
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE') THEN
    DELETE FROM core.submission_events_next WHERE tenant_id = OLD.tenant_id AND id = OLD.id AND created_at = OLD.created_at;
  END IF;
  IF TG_OP IN ('UPDATE', 'INSERT') THEN
    INSERT INTO core.submission_event_keys (id, tenant_id, created_at)
    VALUES (NEW.id, NEW.tenant_id, NEW.created_at) ON CONFLICT (id) DO NOTHING;
    INSERT INTO core.submission_events_next (id, tenant_id, submission_id, type, actor, data, created_at)
    VALUES (NEW.id, NEW.tenant_id, NEW.submission_id, NEW.type, NEW.actor, NEW.data, NEW.created_at);
  END IF;
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION core.sync_submission_event_partition() FROM PUBLIC, wrongform_app;

RESET ROLE;
