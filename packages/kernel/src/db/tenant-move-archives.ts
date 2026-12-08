import type { SqlExecutor } from './pools.js'
import { prepareTenantMoveReference } from './tenant-move-references.js'
import { copyTenantTable, tenantMoveSerializationSettings } from './tenant-move-rows.js'

export async function copyArchiveState(source: SqlExecutor, target: SqlExecutor, tenantId: string): Promise<Record<string, number>> {
  await source.query(tenantMoveSerializationSettings)
  await target.query(tenantMoveSerializationSettings)
  await prepareTenantMoveReference(target, tenantId)
  const templates = await copyTenantTable(source, target, tenantId, { name: 'document_templates', keys: ['id'] })
  const versions = await copyTenantTable(source, target, tenantId, { name: 'document_template_versions', keys: ['template_id', 'version'] })
  await target.query('SET CONSTRAINTS core.document_templates_current_version_fkey IMMEDIATE')
  const bulkJobs = await copyTenantTable(source, target, tenantId, { name: 'document_bulk_jobs', keys: ['id'] })
  const renderJobs = await copyTenantTable(source, target, tenantId, { name: 'document_render_jobs', keys: ['id'] })
  await target.query("SET LOCAL app.tenant_move_archives = 'on'")
  const documents = await copyTenantTable(source, target, tenantId, { name: 'documents', keys: ['id'] })
  await target.query('SET LOCAL app.tenant_move_archives = DEFAULT')
  const schedules = await copyTenantTable(source, target, tenantId, { name: 'export_schedules', keys: ['id'] })
  const exports = await copyTenantTable(source, target, tenantId, { name: 'exports', keys: ['id'] })
  const requests = await copyTenantTable(source, target, tenantId, { name: 'gdpr_requests', keys: ['id'] })
  const eraseTargets = await copyTenantTable(source, target, tenantId, { name: 'gdpr_erase_targets', keys: ['request_id', 'submission_id'] })
  return { document_templates: templates, document_template_versions: versions, document_bulk_jobs: bulkJobs,
    document_render_jobs: renderJobs, documents, export_schedules: schedules, exports, gdpr_requests: requests, gdpr_erase_targets: eraseTargets }
}
