import { v } from '@oxog/vld'
import { migrateSchema, workflowActionSummaryKeysSchema } from '@wrongform/kernel'
import type { SqlExecutor } from '@wrongform/kernel'
import { workflowSummaryFields } from './action-summary.js'

export const directWebhookFields = v.record(v.string()).refine(fields => {
  const keys = Object.keys(fields)
  return keys.length > 0 && workflowActionSummaryKeysSchema.safeParse(keys).success && Object.entries(fields).every(([key, source]) => key === source)
}, 'Choose direct, distinct form fields.')

const scalar = v.union([v.string().max(4096), v.boolean(), v.number().finite(), v.null()])

export async function readWorkflowWebhookFields(tx: SqlExecutor, tenantId: string, submissionId: string,
  contentRevision: string, keys: readonly string[]) {
  const [versions] = await tx.query(`
    SELECT original.schema AS original, current.schema AS current, current.id AS "versionId"
    FROM core.submissions response
    JOIN core.forms form ON form.tenant_id = response.tenant_id AND form.id = response.form_id AND form.deleted_at IS NULL AND form.status = 'published'
    JOIN core.form_versions original ON original.tenant_id = response.tenant_id AND original.form_id = response.form_id AND original.id = response.form_version_id
    JOIN core.form_versions current ON current.tenant_id = form.tenant_id AND current.form_id = form.id AND current.id = form.current_version_id
    WHERE response.tenant_id = $1 AND response.id = $2 AND response.content_revision = $3::bigint
      AND response.deleted_at IS NULL AND response.anonymized_at IS NULL
    FOR SHARE OF form
  `, [tenantId, submissionId, contentRevision])
  if (!versions || typeof versions.versionId !== 'string') return
  const original = migrateSchema(versions.original)
  const current = migrateSchema(versions.current)
  if (!original.success || !current.success) return
  const originalFields = workflowSummaryFields(original.data)
  const currentFields = workflowSummaryFields(current.data)
  if (keys.some(key => !originalFields.has(key) || !currentFields.has(key))) return
  const rows = await tx.query(`
    SELECT chosen.key,
      CASE WHEN jsonb_typeof(response."values" -> chosen.key) IN ('object','array')
        THEN false ELSE true END AS scalar,
      CASE WHEN jsonb_typeof(response."values" -> chosen.key) IN ('string','number','boolean')
        THEN response."values" -> chosen.key ELSE 'null'::jsonb END AS value
    FROM core.submissions response CROSS JOIN unnest($4::text[]) WITH ORDINALITY AS chosen(key, ordinal)
    WHERE response.tenant_id = $1 AND response.id = $2 AND response.content_revision = $3::bigint
      AND response.deleted_at IS NULL AND response.anonymized_at IS NULL
      AND EXISTS (SELECT 1 FROM core.forms form WHERE form.tenant_id = response.tenant_id AND form.id = response.form_id
        AND form.status = 'published' AND form.deleted_at IS NULL AND form.current_version_id = $5)
    ORDER BY chosen.ordinal
  `, [tenantId, submissionId, contentRevision, keys, versions.versionId])
  if (rows.length !== keys.length) return
  const values: [string, v.infer<typeof scalar>][] = []
  for (const [index, row] of rows.entries()) {
    const key = keys[index]
    const parsed = scalar.safeParse(row.value)
    if (!key || row.key !== key || row.scalar !== true || !parsed.success) return
    values.push([key, parsed.data])
  }
  return Object.fromEntries(values)
}
