ALTER TABLE core.document_templates ADD COLUMN archived_at timestamptz;
ALTER TABLE core.document_templates ADD COLUMN archive_revision int NOT NULL DEFAULT 0 CHECK (archive_revision >= 0);

GRANT UPDATE (archived_at, archive_revision) ON core.document_templates TO wrongform_app;
