import { v } from '@oxog/vld'
import { migrateSchema, pluginIdSchema, versionSchema, WfError } from '@wrongform/kernel'
import type { SqlExecutor, WrongformKernel } from '@wrongform/kernel'
import type { Query, QueryField } from '@wrongform/builder-core/query'
import { enabledFields, engineFields } from '../builder-catalog/contributions.js'
import { effectivePluginInstallations } from '../plugins/effective-installations.js'
import { submissionQueryFields } from './query-fields.js'

type CatalogKernel = Pick<WrongformKernel, 'registries' | 'isCurrentPlugin'>
const edition = v.strictObject({ schema: v.unknown(), pluginLock: v.record(pluginIdSchema, versionSchema) })
const protectedField = v.strictObject({ key: v.string(), email: v.boolean() })

export async function readProtectedQueryFields(tx: SqlExecutor, tenantId: string, formId: string): Promise<ReadonlySet<QueryField>> {
  const rows = await tx.query(`
    SELECT DISTINCT node.value->>'key' AS key, COALESCE(node.value->>'type' = 'core-fields/email', false) AS email
    FROM core.form_versions fv
    CROSS JOIN LATERAL jsonb_each(
      CASE WHEN jsonb_typeof(fv.schema->'nodes') = 'object' THEN fv.schema->'nodes' ELSE '{}'::jsonb END
    ) node
    WHERE fv.tenant_id = $1 AND fv.form_id = $2 AND node.value->>'kind' = 'field'
      AND node.value->'sensitive' = 'true'::jsonb AND node.value->>'key' IS NOT NULL
  `, [tenantId, formId])
  const protectedFields = new Set<QueryField>()
  for (const raw of rows) {
    const { key, email } = protectedField.parse(raw)
    protectedFields.add(`values.${key}`)
    if (email) protectedFields.add('respondentEmail')
  }
  return protectedFields
}

export function omitProtectedQueryFields(columns: readonly QueryField[], protectedFields: ReadonlySet<QueryField>): QueryField[] {
  const visible = columns.filter(field => !protectedFields.has(field))
  return visible.length || columns.length === 0 ? visible : ['number']
}

export function omitProtectedColumns(query: Query, protectedFields: ReadonlySet<QueryField>): Query {
  if (!query.columns?.some(field => protectedFields.has(field))) return query
  return { ...query, columns: omitProtectedQueryFields(query.columns, protectedFields) }
}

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

export async function currentSubmissionQueryCatalog(tx: SqlExecutor, kernel: CatalogKernel, tenantId: string, formId: string, versionId: string | null, authority = tx) {
  if (!versionId) return { catalog: submissionQueryFields(undefined, new Map()), statuses: [], protectedFields: new Set<QueryField>() }
  const candidates = tx === authority ? undefined : await effectivePluginInstallations(authority, tenantId)
  const { schema, fields } = await readSubmissionPublication(tx, kernel, tenantId, formId, versionId, candidates)
  const protectedFields = await readProtectedQueryFields(tx, tenantId, formId)
  const catalog = new Map([...submissionQueryFields(schema, engineFields(fields))].filter(([field]) => !protectedFields.has(field)))
  return { catalog, statuses: schema.settings.statuses, protectedFields }
}
