SET LOCAL ROLE wrongform_platform;

CREATE TABLE core.ai_pricing (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  revision bigint NOT NULL DEFAULT 1 CHECK (revision > 0),
  overrides jsonb NOT NULL DEFAULT '[]'::jsonb,
  CONSTRAINT ai_pricing_overrides_check CHECK (jsonb_typeof(overrides) = 'array' AND jsonb_array_length(overrides) <= 250)
);

INSERT INTO core.ai_pricing DEFAULT VALUES;
GRANT SELECT (singleton, overrides) ON core.ai_pricing TO wrongform_app;

RESET ROLE;
