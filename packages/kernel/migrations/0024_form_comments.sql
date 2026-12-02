SET LOCAL ROLE wrongform_platform;

CREATE INDEX comments_form_threads_idx ON core.comments (tenant_id, subject_id, parent_id, id)
  WHERE subject_type = 'form';
GRANT SELECT, INSERT ON core.comments TO wrongform_app;
GRANT UPDATE (resolved_at) ON core.comments TO wrongform_app;

RESET ROLE;
