SET LOCAL ROLE wrongform_platform;

LOCK TABLE core.ai_usage IN SHARE ROW EXCLUSIVE MODE;

INSERT INTO core.usage_counters (tenant_id, period, metric, value)
SELECT tenant_id, period, 'ai_cost_micros', SUM(cost_micros)::bigint
FROM core.ai_usage
WHERE status <> 'reserved' AND priced AND cost_micros > 0
GROUP BY tenant_id, period
ON CONFLICT (tenant_id, period, metric) DO UPDATE SET value = EXCLUDED.value;

CREATE FUNCTION core.update_ai_cost_counter() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  prior_cost bigint := 0;
  next_cost bigint := 0;
  cost_delta bigint;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    prior_cost := CASE WHEN OLD.status <> 'reserved' AND OLD.priced THEN OLD.cost_micros ELSE 0 END;
  END IF;
  IF NEW.status <> 'reserved' AND NEW.priced THEN
    next_cost := NEW.cost_micros;
  END IF;
  cost_delta := next_cost - prior_cost;

  IF cost_delta > 0 THEN
    INSERT INTO core.usage_counters (tenant_id, period, metric, value)
    VALUES (NEW.tenant_id, NEW.period, 'ai_cost_micros', cost_delta)
    ON CONFLICT (tenant_id, period, metric) DO UPDATE
      SET value = core.usage_counters.value + EXCLUDED.value;
  ELSIF cost_delta < 0 THEN
    UPDATE core.usage_counters SET value = value + cost_delta
    WHERE tenant_id = NEW.tenant_id AND period = NEW.period AND metric = 'ai_cost_micros';
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Missing AI cost counter for a priced receipt';
    END IF;
  END IF;
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION core.update_ai_cost_counter() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION core.update_ai_cost_counter() TO wrongform_app;

CREATE TRIGGER ai_usage_update_cost_counter
AFTER INSERT OR UPDATE OF status, priced, cost_micros ON core.ai_usage
FOR EACH ROW EXECUTE FUNCTION core.update_ai_cost_counter();

RESET ROLE;
