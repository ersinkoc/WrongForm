SET LOCAL ROLE wrongform_platform;

GRANT UPDATE (respondent_email) ON core.submissions TO wrongform_app;

RESET ROLE;
