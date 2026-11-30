SET LOCAL ROLE wrongform_platform;

CREATE VIEW core.tenant_plugin_catalog AS
SELECT plugin_id AS id, version, status, candidate_digest,
  (error IS DISTINCT FROM 'plugin.not_configured') AS configured,
  COALESCE(manifest->'displayName', '{}'::jsonb) AS display_name,
  COALESCE(manifest->'description', '{}'::jsonb) AS description,
  ARRAY(SELECT key FROM pg_catalog.jsonb_object_keys(COALESCE(manifest->'dependsOn', '{}'::jsonb)) AS k(key) ORDER BY key) AS depends_on,
  CASE WHEN manifest->>'configScope' IN ('tenant', 'both') THEN manifest->'config' END AS config_schema,
  COALESCE((SELECT jsonb_agg(jsonb_build_object('name', declaration->'name', 'label', declaration->'label') ORDER BY position)
    FROM pg_catalog.jsonb_array_elements(COALESCE(manifest->'secrets', '[]'::jsonb)) WITH ORDINALITY AS declared(declaration, position)
    WHERE declaration->>'scope' = 'tenant' AND 'secrets' = ANY(approved_permissions)), '[]'::jsonb) AS secrets
FROM core.plugin_installations;

GRANT SELECT ON core.tenant_plugin_catalog TO wrongform_app;

CREATE FUNCTION core.effective_tenant_plugins(target_tenant text) RETURNS TABLE (plugin_id text)
LANGUAGE sql STABLE SECURITY INVOKER
SET search_path = pg_catalog
AS $$
  WITH RECURSIVE selected AS MATERIALIZED (
    SELECT installation.id, installation.status, installation.depends_on
    FROM core.tenant_plugins AS preference
    JOIN core.tenant_plugin_catalog AS installation ON installation.id = preference.plugin_id
    WHERE preference.tenant_id = target_tenant AND preference.enabled
  ), blocked(id) AS (
    SELECT id FROM selected
    WHERE status <> 'installed' OR EXISTS (
      SELECT 1 FROM unnest(depends_on) dependency(id)
      WHERE NOT EXISTS (SELECT 1 FROM selected AS needed WHERE needed.id = dependency.id)
    )
    UNION
    SELECT selected.id FROM selected JOIN blocked ON blocked.id = ANY(selected.depends_on)
  )
  SELECT selected.id FROM selected WHERE NOT EXISTS (SELECT 1 FROM blocked WHERE blocked.id = selected.id)
$$;

REVOKE EXECUTE ON FUNCTION core.effective_tenant_plugins(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION core.effective_tenant_plugins(text) TO wrongform_app;

RESET ROLE;
