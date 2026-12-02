SET LOCAL ROLE wrongform_platform;
GRANT UPDATE (locale) ON core.respondent_sessions TO wrongform_app;
RESET ROLE;
