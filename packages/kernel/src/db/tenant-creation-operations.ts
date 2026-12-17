export const tenantPrimaryCreationOperations = [
  'apikey.create', 'domain.create', 'invitation.create', 'role.create', 'scim.credential.create',
  'workspace.create', 'workspace_grant.create',
] as const

export const tenantContentCreationOperations = [
  'ai.digitize.docx', 'ai.digitize.image', 'ai.digitize.job', 'ai.digitize.source', 'block.create', 'dashboard.create',
  'dataset.create', 'dataset.import', 'document.batch', 'document.create', 'document.overlay.upload',
  'document.regenerate', 'document_template.create', 'export.create', 'export.schedule.create',
  'form.comment.create', 'form.create', 'form.duplicate', 'form.link.bulk', 'form.link.create', 'form.media.upload',
  'form.publish', 'form.restore', 'gdpr.request.create', 'legal_hold.create', 'submission.correction.create',
  'submission.create', 'submission.note.create', 'submission.view.create', 'tenant_script.create',
  'theme.create', 'theme.media.upload', 'webhook.create', 'webhook.redeliver', 'workflow.create',
  'workflow.run.create', 'workflow.run.retry',
] as const

export type TenantCreationOperation = (typeof tenantPrimaryCreationOperations)[number] | (typeof tenantContentCreationOperations)[number]
