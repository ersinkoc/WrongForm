SET LOCAL ROLE wrongform_platform;

CREATE TABLE core.submission_partition_state (
  singleton boolean PRIMARY KEY CHECK (singleton),
  source_oid text NOT NULL,
  shadow_oid text NOT NULL,
  last_submission_id text,
  copy_complete boolean NOT NULL DEFAULT false,
  started_at timestamptz NOT NULL DEFAULT now()
);

REVOKE ALL ON core.submission_partition_state FROM PUBLIC, wrongform_app;

CREATE FUNCTION core.sync_submission_partition() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $$
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE') THEN
    DELETE FROM core.submissions_next
      WHERE tenant_id = OLD.tenant_id AND id = OLD.id AND created_at = OLD.created_at;
  END IF;
  IF TG_OP IN ('INSERT', 'UPDATE') THEN
    INSERT INTO core.submissions_next SELECT (NEW).*;
  END IF;
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION core.sync_submission_partition() FROM PUBLIC, wrongform_app;

RESET ROLE;
