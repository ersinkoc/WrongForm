import { newId, WfError } from '@wrongform/kernel'
import type { OutboxTransaction, RateLimitRule, RequestContext, SqlExecutor, TenantContentRouter, WrongformKernel } from '@wrongform/kernel'
import { responseExportAcceptedSchema } from '@wrongform/builder-core/query'
import type { ExportFormat, ResponseExportRequest } from '@wrongform/builder-core/query'
import { canonicalJsonHash } from '../canonical-json.js'
import { requireFormPermission, requireFormWorkspace, withFormScope } from '../forms/form-access.js'
import type { FormScope } from '../forms/form-access.js'
import { loadForm } from '../forms/form-records.js'
import { replayCreation } from '../tenancy/creation-requests.js'
import { effectivePluginInstallations } from '../plugins/effective-installations.js'
import { readLatestSubmissionNumber } from '../submissions/response-notices.js'
import { resolveExportFormat } from './render-output.js'
import { prepareExportSelection } from './response-selection.js'
import { pinExportTransformer } from '../scripts/export-row-transformer.js'

type RequestKernel = Pick<WrongformKernel, 'registries' | 'isCurrentPlugin'>
type RequestForm = Pick<Awaited<ReturnType<typeof loadForm>>, 'id' | 'workspaceId' | 'currentVersionId'>
type RequestQuery = Omit<ResponseExportRequest, 'format' | 'transformer'>

export async function planResponseExport(tx: SqlExecutor, kernel: RequestKernel, tenantId: string, form: RequestForm,
  locale: string, format: ExportFormat, query: RequestQuery, storageAvailable: boolean, transformer?: string, authority = tx) {
  if (!storageAvailable) throw new WfError('plugin.unavailable', 'Private export storage is unavailable')
  const versionId = form.currentVersionId
  if (!versionId) throw new WfError('conflict.form_not_published', 'Publish the form before exporting responses')
  const installations = await effectivePluginInstallations(authority, tenantId)
  resolveExportFormat(kernel, installations, format)
  const transform = transformer ? await pinExportTransformer(tx, tenantId, transformer) : undefined
  const presence = { tenantId, formId: form.id, workspaceId: form.workspaceId }
  const latestNumber = await readLatestSubmissionNumber(tx, presence)
  await prepareExportSelection(tx, kernel, { ...presence, versionId, latestNumber, locale, query, installations,
    ...(query.repeat && { repeat: query.repeat }) })
  return { tenantId, formId: form.id, versionId, format, query: { ...query, ...(transform && { transform }) }, latestNumber }
}

type Plan = Awaited<ReturnType<typeof planResponseExport>>

export async function enqueueResponseExport(tx: OutboxTransaction, plan: Plan, { actor, locale, now }: Pick<FormScope, 'actor' | 'locale' | 'now'>) {
  const { tenantId, formId, versionId, format, query, latestNumber } = plan
  const id = newId('exp')
  await tx.query(`
    INSERT INTO core.exports (id,tenant_id,form_id,form_version_id,format,locale,query,latest_number,requested_by,requested_by_kind,created_at,updated_at)
    VALUES ($1,$2,$3,$4,$5,$6,$7::text::jsonb,$8,$9,$10,$11,$11)
  `, [id, tenantId, formId, versionId, format, locale, JSON.stringify(query), latestNumber, actor.id, actor.kind, now])
  await tx.emit('core.export_requested', {}, { subject: { type: 'export', id } })
  return { id, status: 'queued' as const }
}

export async function authorizeExportForm(tx: SqlExecutor, scope: FormScope, formId: string, authority: SqlExecutor, lock = false) {
  const form = await loadForm(tx, scope, formId, 'submissions:read', false, authority)
  if (tx === authority) requireFormPermission(scope, 'submissions:export', form.workspaceId)
  else await requireFormWorkspace(authority, scope, 'submissions:export', form.workspaceId, lock)
  return form
}

/** REST and MCP requests share one budget for each requester. */
export function responseExportRateLimit({ tenantId, actor }: Pick<RequestContext, 'tenantId' | 'actor'>): RateLimitRule | null {
  return tenantId && actor
    ? { namespace: 'response-export-create', subject: `${tenantId}:${actor.kind}:${actor.id}`, limit: 12, windowMs: 600_000 } : null
}

export function createResponseExportRequest(kernel: RequestKernel & Pick<WrongformKernel, 'events' | 'requests'>, storageAvailable: boolean,
  content?: Pick<TenantContentRouter, 'write'>) {
  const withScope = withFormScope(kernel, content)
  return (formId: string, { format, transformer, ...query }: ResponseExportRequest, idempotencyKey: string | null) =>
    withScope(async (tx, scope, authority) => {
      const { tenantId, actor, locale, now } = scope
      const form = await authorizeExportForm(tx, scope, formId, authority, true)
      return replayCreation(tx, { tenantId, actorId: actor.id, operation: 'export.create' }, idempotencyKey,
        [formId, canonicalJsonHash({ format, query, ...(transformer && { transformer }) })], responseExportAcceptedSchema, async () => {
          const plan = await planResponseExport(tx, kernel, tenantId, form, locale, format, query, storageAvailable, transformer, authority)
          return enqueueResponseExport(tx, plan, { actor, locale, now })
        })
    })
}
