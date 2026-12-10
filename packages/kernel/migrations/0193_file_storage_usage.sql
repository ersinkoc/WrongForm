SET LOCAL ROLE wrongform_platform;

CREATE TABLE core.file_storage_usage (
  tenant_id text PRIMARY KEY,
  retained_bytes bigint NOT NULL CHECK (retained_bytes > 0)
);

ALTER TABLE core.file_storage_usage ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.file_storage_usage FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON core.file_storage_usage
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

REVOKE ALL ON core.file_storage_usage FROM PUBLIC, wrongform_app;
GRANT SELECT ON core.file_storage_usage TO wrongform_app;

CREATE FUNCTION core.update_file_storage_usage() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $$
DECLARE
  old_tenant text;
  new_tenant text;
  old_bytes bigint := 0;
  new_bytes bigint := 0;
  change record;
  current_bytes bigint;
BEGIN
  IF TG_OP <> 'INSERT' AND OLD.status IN ('clean', 'quarantined') THEN
    old_tenant := OLD.tenant_id;
    old_bytes := OLD.size;
  END IF;
  IF TG_OP <> 'DELETE' AND NEW.status IN ('clean', 'quarantined') THEN
    new_tenant := NEW.tenant_id;
    new_bytes := NEW.size;
  END IF;

  FOR change IN
    SELECT tenant_id, sum(bytes)::bigint AS delta
    FROM (VALUES (old_tenant, -old_bytes), (new_tenant, new_bytes)) AS amounts(tenant_id, bytes)
    GROUP BY tenant_id HAVING sum(bytes) <> 0 ORDER BY tenant_id
  LOOP
    IF change.delta > 0 THEN
      INSERT INTO core.file_storage_usage AS usage (tenant_id, retained_bytes)
      VALUES (change.tenant_id, change.delta)
      ON CONFLICT (tenant_id) DO UPDATE SET retained_bytes = usage.retained_bytes + EXCLUDED.retained_bytes;
    ELSE
      SELECT retained_bytes INTO current_bytes FROM core.file_storage_usage
      WHERE tenant_id = change.tenant_id FOR UPDATE;
      IF current_bytes IS NULL OR current_bytes < -change.delta THEN
        RAISE EXCEPTION 'File storage usage does not match retained files' USING ERRCODE = '23514';
      ELSIF current_bytes = -change.delta THEN
        DELETE FROM core.file_storage_usage WHERE tenant_id = change.tenant_id;
      ELSE
        UPDATE core.file_storage_usage SET retained_bytes = current_bytes + change.delta WHERE tenant_id = change.tenant_id;
      END IF;
    END IF;
  END LOOP;
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION core.update_file_storage_usage() FROM PUBLIC, wrongform_app;

CREATE TRIGGER file_storage_usage_change AFTER INSERT OR UPDATE OF tenant_id, size, status OR DELETE ON core.files
FOR EACH ROW EXECUTE FUNCTION core.update_file_storage_usage();

INSERT INTO core.file_storage_usage (tenant_id, retained_bytes)
SELECT tenant_id, sum(size)::bigint FROM core.files
WHERE status IN ('clean', 'quarantined') GROUP BY tenant_id HAVING sum(size) > 0;

RESET ROLE;
