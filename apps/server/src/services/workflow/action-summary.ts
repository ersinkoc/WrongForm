import { v } from '@oxog/vld'
import { nodesInScope } from '@wrongform/builder-core'
import type { FormSchema, Text } from '@wrongform/builder-core'
import { migrateSchema, workflowActionSummaryValueSchema } from '@wrongform/kernel'
import type { SqlExecutor } from '@wrongform/kernel'
import { isSubmissionFileField } from '../submissions/submission-files.js'

export function workflowSummaryFields(form: FormSchema): Map<string, Text> {
  const available = new Map<string, Text>()
  for (const field of nodesInScope(form.nodes, form.pages.flatMap(page => page.children))) {
    if (field.kind !== 'field' || field.sensitive || isSubmissionFileField(field.type)) continue
    available.set(field.key, field.label ?? { [form.settings.defaultLocale]: field.key })
  }
  return available
}

export async function readWorkflowActionSummary(tx: SqlExecutor, tenantId: string, submissionId: string, keys: readonly string[]) {
  if (keys.length === 0) return []
  const [versions] = await tx.query(`
    SELECT original.schema AS original, current.schema AS current, current.id AS "versionId"
    FROM core.submissions s
    JOIN core.forms f ON f.tenant_id = s.tenant_id AND f.id = s.form_id AND f.deleted_at IS NULL AND f.status = 'published'
    JOIN core.form_versions original ON original.tenant_id = s.tenant_id AND original.form_id = s.form_id AND original.id = s.form_version_id
    JOIN core.form_versions current ON current.tenant_id = f.tenant_id AND current.form_id = f.id AND current.id = f.current_version_id
    WHERE s.tenant_id = $1 AND s.id = $2 AND s.deleted_at IS NULL AND s.anonymized_at IS NULL
  `, [tenantId, submissionId])
  if (!versions || typeof versions.versionId !== 'string') return []
  const original = migrateSchema(versions.original)
  const current = migrateSchema(versions.current)
  if (!original.success || !current.success) return []
  const originalFields = workflowSummaryFields(original.data)
  const currentFields = workflowSummaryFields(current.data)
  const permitted = keys.filter(key => originalFields.has(key) && currentFields.has(key))
  if (!permitted.length) return []
  const rows = await tx.query(`
    SELECT chosen.key, CASE WHEN jsonb_typeof(s."values" -> chosen.key) = 'string' AND char_length(s."values" ->> chosen.key) > 256
      THEN to_jsonb(left(s."values" ->> chosen.key, 255) || '…') ELSE s."values" -> chosen.key END AS value
    FROM core.submissions s CROSS JOIN unnest($3::text[]) WITH ORDINALITY AS chosen(key, ordinal)
    WHERE s.tenant_id = $1 AND s.id = $2 AND s.deleted_at IS NULL AND s.anonymized_at IS NULL
      AND EXISTS (SELECT 1 FROM core.forms f WHERE f.tenant_id = s.tenant_id AND f.id = s.form_id
        AND f.status = 'published' AND f.deleted_at IS NULL AND f.current_version_id = $4)
    ORDER BY chosen.ordinal
  `, [tenantId, submissionId, permitted, versions.versionId])
  return rows.flatMap(row => {
    const key = v.string().parse(row.key)
    const value = workflowActionSummaryValueSchema.safeParse(row.value)
    const label = originalFields.get(key)
    return value.success && label ? [{ label, value: value.data }] : []
  })
}
