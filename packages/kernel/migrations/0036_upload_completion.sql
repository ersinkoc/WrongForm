SET LOCAL ROLE wrongform_platform;
GRANT UPDATE (mime, size, sha256) ON core.files TO wrongform_app;
RESET ROLE;
