SET LOCAL ROLE wrongform_platform;

ALTER TABLE core.files ADD COLUMN media_workspace_id text;
ALTER TABLE core.files DROP CONSTRAINT files_owner_type_check;
ALTER TABLE core.files ADD CONSTRAINT files_owner_type_check CHECK (
  owner_type IN ('respondent_session','submission','theme','template','document','export','gdpr','ai','form_media')
);
ALTER TABLE core.files ADD CONSTRAINT files_media_workspace_fkey
  FOREIGN KEY (tenant_id, media_workspace_id) REFERENCES core.workspaces (tenant_id, id);
ALTER TABLE core.files ADD CONSTRAINT files_media_owner_check CHECK (
  (owner_type <> 'form_media' AND media_workspace_id IS NULL)
  OR (owner_type = 'form_media' AND media_workspace_id IS NOT NULL AND owner_id = media_workspace_id
    AND respondent_session_id IS NULL AND expires_at IS NULL)
);
CREATE INDEX files_clean_media_workspace_idx ON core.files (tenant_id, media_workspace_id, id)
  WHERE owner_type = 'form_media' AND status = 'clean';

RESET ROLE;
