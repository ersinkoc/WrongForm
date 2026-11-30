SET LOCAL ROLE wrongform_platform;

CREATE TABLE core.installation_settings (
  singleton boolean PRIMARY KEY DEFAULT true,
  public_url text NOT NULL,
  CONSTRAINT installation_settings_singleton_check CHECK (singleton)
);

GRANT SELECT (public_url) ON core.installation_settings TO wrongform_app;

RESET ROLE;
