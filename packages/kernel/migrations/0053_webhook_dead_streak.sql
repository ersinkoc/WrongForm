SET LOCAL ROLE wrongform_platform;

ALTER TABLE core.webhooks ADD COLUMN dead_streak int NOT NULL DEFAULT 0 CHECK (dead_streak BETWEEN 0 AND 10);
GRANT UPDATE (dead_streak) ON core.webhooks TO wrongform_app;

RESET ROLE;
