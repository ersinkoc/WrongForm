import { v } from '@oxog/vld'
import type { FieldNode, FormSchema } from '@wrongform/builder-core'
import { migrateSchema, WfError } from '@wrongform/kernel'
import type { SqlExecutor } from '@wrongform/kernel'
import { formIdSchema } from '../../api/schemas/forms.js'
import { storedTenantSettings } from '../../api/schemas/tenant-settings.js'
import { projectedFields } from '../submissions/submission-fields.js'

const created = v.object({
  formId: formIdSchema,
  versionId: v.string().regex(/^fv_[0-9A-HJKMNP-TV-Z]{26}$/u),
  values: v.record(v.unknown()),
})
const organizationFields = {
  tenantStatus: v.enum(['active', 'suspended']),
  brandName: v.string(),
  tenantSettings: v.unknown(),
}
const organization = v.strictObject(organizationFields)
const source = v.strictObject({
  ...organizationFields,
  formTitle: v.string(),
  workspaceId: v.string(),
  schema: v.unknown(),
  number: v.number().int().positive(),
  locale: v.string().min(1).max(64).nullable(),
  respondentEmail: v.string().nullable(),
  verifiedEmail: v.string().nullable(),
})

export async function loadSubmissionNotification(db: SqlExecutor, tenantId: string, submissionId: string, input: unknown, authority = db) {
  const { formId, versionId, values } = created.parse(input)
  const [stored] = await db.query(`
    SELECT t.status AS "tenantStatus", t.name AS "brandName", t.settings AS "tenantSettings",
      f.title AS "formTitle", f.workspace_id AS "workspaceId", fv.schema, s.number::float8 AS number, s.meta->>'locale' AS locale,
      s.respondent_email::text AS "respondentEmail", r.verified->>'email' AS "verifiedEmail"
    FROM core.submissions s
    JOIN core.tenants t ON t.id = s.tenant_id AND t.status <> 'deleted'
    JOIN core.forms f ON f.tenant_id = s.tenant_id AND f.id = s.form_id AND f.deleted_at IS NULL
    JOIN core.workspaces w ON w.tenant_id = f.tenant_id AND w.id = f.workspace_id AND w.archived_at IS NULL
    JOIN core.form_versions fv ON fv.tenant_id = s.tenant_id AND fv.form_id = s.form_id AND fv.id = s.form_version_id
    LEFT JOIN core.respondent_sessions r ON r.tenant_id = s.tenant_id AND r.id = s.session_id
      AND r.form_id = s.form_id AND r.form_version_id = s.form_version_id
    WHERE s.tenant_id = $1 AND s.id = $2 AND s.form_id = $3 AND s.form_version_id = $4
      AND s.deleted_at IS NULL AND s.anonymized_at IS NULL
  `, [tenantId, submissionId, formId, versionId])
  if (!stored) return
  const data = source.safeParse(stored)
  if (!data.success) throw new WfError('db.invalid_submission', 'Invalid form notification source')
  const { schema, tenantStatus, brandName, tenantSettings, ...details } = data.data
  const current = authority === db ? { tenantStatus, brandName, tenantSettings } : (await authority.query(`
    SELECT t.status AS "tenantStatus", t.name AS "brandName", t.settings AS "tenantSettings"
    FROM core.tenants t JOIN core.workspaces w ON w.tenant_id = t.id
    WHERE t.id = $1 AND t.status <> 'deleted' AND w.id = $2 AND w.archived_at IS NULL
    FOR SHARE OF t, w
  `, [tenantId, details.workspaceId]))[0]
  if (!current) return
  const authoritative = organization.parse(current)
  const publication = migrateSchema(schema)
  if (!publication.success) throw new WfError('db.invalid_form_version', 'Invalid submission publication')
  const { branding } = storedTenantSettings.parse(authoritative.tenantSettings)
  const brand = { name: authoritative.brandName, ...(branding.primary && { primary: branding.primary }) }
  return { ...details, tenantStatus: authoritative.tenantStatus, formId, values, schema: publication.data, brand }
}

export function notificationAnswers(schema: FormSchema, values: Readonly<Record<string, unknown>>, locale: string,
  isHidden: (node: FieldNode) => boolean = () => false) {
  const answers: { label: string; value: string }[] = []
  for (const { node, value } of projectedFields(schema, values)) {
    if (node.sensitive || isHidden(node) || (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean')) continue
    const label = node.label?.[locale] ?? node.label?.[schema.settings.defaultLocale] ?? node.key
    answers.push({ label: label.slice(0, 160), value: String(value).slice(0, 512) })
    if (answers.length === 100) break
  }
  return answers
}
