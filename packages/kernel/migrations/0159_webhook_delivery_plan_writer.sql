SET LOCAL ROLE wrongform_platform;

CREATE FUNCTION core.write_webhook_delivery_plan(
  delivery_id text, scope_id text, endpoint_id text, origin_event_id text, origin_event_type text,
  origin_form_id text, endpoint_hash text, request_body text
) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog
AS $$
DECLARE
  conflict_schema text;
  conflict_table text;
  conflict_constraint text;
BEGIN
  INSERT INTO core.webhook_deliveries (id, tenant_id, webhook_id, event_id, event_type, form_id, target_hash, payload)
  VALUES (delivery_id, scope_id, endpoint_id, origin_event_id, origin_event_type, origin_form_id, endpoint_hash, request_body);
EXCEPTION WHEN unique_violation THEN
  GET STACKED DIAGNOSTICS conflict_schema = SCHEMA_NAME, conflict_table = TABLE_NAME, conflict_constraint = CONSTRAINT_NAME;
  IF conflict_schema = 'core' AND (
      (conflict_table = 'webhook_deliveries' AND conflict_constraint = 'webhook_deliveries_initial_event_idx')
      OR (conflict_table = 'webhook_delivery_keys' AND conflict_constraint = 'webhook_delivery_keys_initial_event_idx')
    ) THEN
    RETURN;
  END IF;
  RAISE;
END;
$$;

REVOKE ALL ON FUNCTION core.write_webhook_delivery_plan(text, text, text, text, text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION core.write_webhook_delivery_plan(text, text, text, text, text, text, text, text) TO wrongform_app;

RESET ROLE;
