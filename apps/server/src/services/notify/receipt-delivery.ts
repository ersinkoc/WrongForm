import { v } from '@oxog/vld'
import { nodesInScope } from '@wrongform/builder-core'
import { migrateSchema, WfError } from '@wrongform/kernel'
import type { EventConsumers, SqlExecutor, WrongformKernelOptions } from '@wrongform/kernel'
import { formIdSchema } from '../../api/schemas/forms.js'
import { storedTenantSettings } from '../../api/schemas/tenant-settings.js'
import { projectedFields } from '../submissions/submission-fields.js'
import type { createFormEmailRenderer } from './form-email.js'

const created = v.object({
  formId: formIdSchema,
  versionId: v.string().regex(/^fv_[0-9A-HJKMNP-TV-Z]{26}$/u),
  values: v.record(v.unknown()),
})
const source = v.strictObject({
  tenantStatus: v.enum(['active', 'suspended']),
  brandName: v.string(),
  tenantSettings: v.unknown(),
  formTitle: v.string(),
  schema: v.unknown(),
  number: v.number().int().positive(),
  locale: v.string().min(1).max(64).nullable(),
  respondentEmail: v.string().nullable(),
  verifiedEmail: v.string().nullable(),
})
const email = v.email()

async function loadReceiptSource(db: SqlExecutor, tenantId: string, submissionId: string, formId: string, versionId: string) {
  const [stored] = await db.query(`
    SELECT t.status AS "tenantStatus", t.name AS "brandName", t.settings AS "tenantSettings",
      f.title AS "formTitle", fv.schema, s.number::float8 AS number, s.meta->>'locale' AS locale,
      s.respondent_email::text AS "respondentEmail", r.verified->>'email' AS "verifiedEmail"
    FROM core.submissions s
    JOIN core.tenants t ON t.id = s.tenant_id AND t.status <> 'deleted'
    JOIN core.forms f ON f.tenant_id = s.tenant_id AND f.id = s.form_id AND f.deleted_at IS NULL
    JOIN core.form_versions fv ON fv.tenant_id = s.tenant_id AND fv.form_id = s.form_id AND fv.id = s.form_version_id
    LEFT JOIN core.respondent_sessions r ON r.tenant_id = s.tenant_id AND r.id = s.session_id
      AND r.form_id = s.form_id AND r.form_version_id = s.form_version_id
    WHERE s.tenant_id = $1 AND s.id = $2 AND s.form_id = $3 AND s.form_version_id = $4
      AND s.deleted_at IS NULL AND s.anonymized_at IS NULL
  `, [tenantId, submissionId, formId, versionId])
  if (!stored) return
  const data = source.safeParse(stored)
  if (!data.success) throw new WfError('db.invalid_submission', 'Invalid receipt source')
  return data.data
}

function answerCopy(schema: Parameters<typeof projectedFields>[0], values: Readonly<Record<string, unknown>>, locale: string) {
  const answers: { label: string; value: string }[] = []
  for (const { node, value } of projectedFields(schema, values)) {
    if (node.sensitive || (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean')) continue
    const label = node.label?.[locale] ?? node.label?.[schema.settings.defaultLocale] ?? node.key
    answers.push({ label: label.slice(0, 160), value: String(value).slice(0, 512) })
    if (answers.length === 100) break
  }
  return answers
}

function emailFieldValue(schema: Parameters<typeof projectedFields>[0], values: Readonly<Record<string, unknown>>, field: string) {
  for (const published of nodesInScope(schema.nodes, schema.pages.flatMap(page => page.children))) {
    if (published.kind === 'field' && published.key === field && published.type === 'core-fields/email') {
      return Object.hasOwn(values, field) ? values[field] : undefined
    }
  }
}

export function registerSubmissionReceiptDelivery({ consumers, notify, render }: {
  readonly consumers: EventConsumers
  readonly notify?: NonNullable<WrongformKernelOptions['platformNotify']>
  readonly render: Awaited<ReturnType<typeof createFormEmailRenderer>>
}) {
  return consumers.registerCore('submission.created', 'send-submission-receipt', async (event, { transaction, signal }) => {
    if (!event.tenantId || event.subject.type !== 'submission') return
    const { formId, versionId, values } = created.parse(event.data)
    const stored = await loadReceiptSource(transaction, event.tenantId, event.subject.id, formId, versionId)
    if (!stored) return
    const publication = migrateSchema(stored.schema)
    if (!publication.success) throw new WfError('db.invalid_form_version', 'Invalid submission publication')
    const { data: schema } = publication
    const receipt = schema.settings.notifications?.respondentReceipt
    if (!receipt?.enabled) return
    const recipient = receipt.emailKey === undefined ? stored.respondentEmail : emailFieldValue(schema, values, receipt.emailKey)
    const address = email.safeParse(recipient).data
    if (!address) return
    if (stored.tenantStatus !== 'active') throw new WfError('tenant.suspended', 'The tenant is suspended')
    if (!notify) throw new WfError('plugin.unavailable', 'Form receipt delivery is not configured')

    const locale = stored.locale ?? schema.settings.defaultLocale
    const { branding } = storedTenantSettings.parse(stored.tenantSettings)
    const brand = { name: stored.brandName, ...(branding.primary && { primary: branding.primary }) }
    const verified = stored.verifiedEmail?.toLowerCase() === address.toLowerCase()
    const answers = receipt.includeAnswers && verified ? answerCopy(schema, values, locale) : []
    const content = render({ template: 'form-receipt', formTitle: stored.formTitle, number: stored.number, locale, brand, answers })
    signal.throwIfAborted()
    await notify.send({ template: 'form-receipt', locale, to: address, data: {}, content })
  })
}
