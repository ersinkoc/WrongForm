import { v } from '@oxog/vld'
import { migrateSchema, pluginIdSchema, versionSchema, WfError } from '@wrongform/kernel'
import type { SqlExecutor, WrongformKernel } from '@wrongform/kernel'
import { enabledFields, engineFields } from '../builder-catalog/contributions.js'
import { effectivePluginInstallations } from '../plugins/effective-installations.js'
import { submissionQueryFields } from './query-fields.js'

type CatalogKernel = Pick<WrongformKernel, 'registries' | 'isCurrentPlugin'>
const edition = v.strictObject({ schema: v.unknown(), pluginLock: v.record(pluginIdSchema, versionSchema) })

export async function readSubmissionPublication(tx: SqlExecutor, kernel: CatalogKernel, tenantId: string, formId: string,
  versionId: string, candidates?: Awaited<ReturnType<typeof effectivePluginInstallations>>) {
  const [stored] = await tx.query(`
    SELECT fv.schema, fv.plugin_lock AS "pluginLock" FROM core.form_versions fv
    WHERE fv.tenant_id = $1 AND fv.form_id = $2 AND fv.id = $3
  `, [tenantId, formId, versionId])
  const publication = edition.parse(stored)
  const migrated = migrateSchema(publication.schema)
  if (!migrated.success) throw new WfError('db.invalid_form_schema', 'The stored form schema is invalid')
  const installations = candidates ?? await effectivePluginInstallations(tx, tenantId)
  const available = new Set(Object.entries(publication.pluginLock).flatMap(([id, version]) => {
    const installed = installations.get(id)
    return installed && installed.version === version && kernel.isCurrentPlugin?.(id, installed.candidate) ? [id] : []
  }))
  return { schema: migrated.data, fields: enabledFields(kernel.registries, available) }
}

export async function currentSubmissionQueryCatalog(tx: SqlExecutor, kernel: CatalogKernel, tenantId: string, formId: string, versionId: string | null) {
  if (!versionId) return { catalog: submissionQueryFields(undefined, new Map()), statuses: [] }
  const { schema, fields } = await readSubmissionPublication(tx, kernel, tenantId, formId, versionId)
  return { catalog: submissionQueryFields(schema, engineFields(fields)), statuses: schema.settings.statuses }
}
