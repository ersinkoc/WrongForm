import { v } from '@oxog/vld'
import { can, migrateSchema, WfError } from '@wrongform/kernel'
import type { SqlExecutor, SubmissionAnalysisPreviewRequest, TenantContentReader, WrongformKernel } from '@wrongform/kernel'
import { resolveDocumentProvider } from '../../documents/render-jobs.js'
import type { UploadStorageSelection } from '../../files/upload-records.js'
import { allowedFormWorkspaces, requireFormWorkspace, withFormReadScope } from '../../forms/form-access.js'
import type { FormScope } from '../../forms/form-access.js'
import { submissionRevisionSchema, submissionTag } from '../../submissions/metadata.js'
import { pinnedSubmissionPlugins } from '../../submissions/submission-engine.js'
import type { createAiGateway } from '../gateway.js'
import { extractSubmissionDocument } from './extract.js'
import { prepareSubmissionDocumentPages, readSubmissionDocumentSource } from './source.js'
import { analyzeSubmissionText } from './text.js'
import { readSummaryDocumentText, sameSummaryDocumentSources, summaryDocumentSources } from './summary-documents.js'

type AnalysisKernel = Pick<WrongformKernel, 'events' | 'requests' | 'registries' | 'isCurrentPlugin'>
type Gateway = Pick<ReturnType<typeof createAiGateway>, 'chat'>
type AnalysisRequest = SubmissionAnalysisPreviewRequest & { readonly submissionId: string; readonly etag: string }
const stored = v.strictObject({
  workspaceId: v.string(), formId: v.string(), versionId: v.string(), revision: submissionRevisionSchema,
  schema: v.unknown(), values: v.record(v.unknown()), pluginLock: v.record(v.string()),
})

function stale() {
  return new WfError('conflict.stale', 'The response changed during analysis')
}

export async function readSubmissionAnalysisInput(tx: SqlExecutor, scope: FormScope, kernel: Pick<AnalysisKernel, 'isCurrentPlugin' | 'registries'>, request: AnalysisRequest, authority = tx) {
  if (!can(scope.permissions, 'ai:use')) throw new WfError('auth.forbidden', 'AI permission is required in this organization')
  const workspaces = allowedFormWorkspaces(scope, 'submissions:read')
  const { submissionId } = request
  const { tenantId } = scope
  const [record] = await tx.query(`
    SELECT s.form_id AS "formId", s.form_version_id AS "versionId", s."values", s.revision::text AS revision,
      w.id AS "workspaceId", fv.schema, fv.plugin_lock AS "pluginLock"
    FROM core.submissions s
    JOIN core.forms f ON f.tenant_id = s.tenant_id AND f.id = s.form_id AND f.deleted_at IS NULL
    JOIN core.workspaces w ON w.tenant_id = f.tenant_id AND w.id = f.workspace_id AND w.archived_at IS NULL
    JOIN core.form_versions fv ON fv.tenant_id = s.tenant_id AND fv.form_id = s.form_id AND fv.id = s.form_version_id
    WHERE s.tenant_id = $1 AND s.id = $2 AND s.deleted_at IS NULL AND s.anonymized_at IS NULL
      AND ($3::text[] IS NULL OR w.id = ANY($3))
  `, [tenantId, submissionId, workspaces])
  if (!record) throw new WfError('submissions.not_found', 'The response was not found')
  const { workspaceId, formId, versionId, revision, values, pluginLock, schema: raw } = stored.parse(record)
  if (tx !== authority) await requireFormWorkspace(authority, scope, 'submissions:read', workspaceId)
  if (submissionTag({ id: submissionId, revision }) !== request.etag) throw stale()
  const schema = migrateSchema(raw)
  if (!schema.success) throw new WfError('db.invalid_form_schema', 'The stored form schema is invalid')
  const enabled = await pinnedSubmissionPlugins(authority, { link: { tenantId }, form: { pluginLock } }, kernel)
  const [tenant] = await authority.query('SELECT db_target FROM core.tenants WHERE id = $1', [tenantId])
  const placement = v.string().parse(tenant?.db_target)
  const snapshot = { tenantId, workspaceId, formId, versionId, revision, placement }
  const common = { snapshot, schema: schema.data, values, enabled, locale: scope.locale, requestId: scope.requestId }
  if (request.kind !== 'extract') {
    const documents = request.kind === 'summary'
      ? await summaryDocumentSources(tx, { ...snapshot, submissionId }, schema.data, values, kernel.registries, enabled) : []
    return { ...common, kind: request.kind, documents }
  }
  const plans = schema.data.settings.ai?.extract?.filter(plan => plan.name === request.name)
  const plan = plans?.[0]
  if (plans?.length !== 1 || !plan) throw new WfError('validation.ai_request', 'Select a published extraction plan')
  const { sourceFileKey } = plan
  const file = await readSubmissionDocumentSource(tx, { ...snapshot, submissionId }, sourceFileKey, request.fileId)
  return { ...common, kind: request.kind, name: plan.name, sourceFileKey, file }
}

export function createSubmissionAnalysis(kernel: AnalysisKernel, gateway: Gateway, storage?: UploadStorageSelection,
  content?: Pick<TenantContentReader, 'read'>) {
  const withScope = withFormReadScope(kernel, content)
  return async (request: AnalysisRequest, signal: AbortSignal) => {
    signal.throwIfAborted()
    const prepared = await withScope(async (tx, scope, authority) => {
      const analysis = await readSubmissionAnalysisInput(tx, scope, kernel, request, authority)
      const provider = analysis.kind === 'extract' && analysis.file.mime === 'application/pdf'
        ? await resolveDocumentProvider(authority, kernel, scope.tenantId) : undefined
      return { analysis, rasterize: provider?.rasterize }
    })
    const { analysis } = prepared
    const { snapshot, schema, locale, enabled, requestId } = analysis
    const { tenantId, workspaceId, formId, versionId } = snapshot
    async function requireCurrent() {
      signal.throwIfAborted()
      const next = await withScope((tx, scope, authority) => readSubmissionAnalysisInput(tx, scope, kernel, request, authority))
      if (next.snapshot.tenantId !== tenantId || next.snapshot.workspaceId !== workspaceId || next.snapshot.formId !== formId ||
          next.snapshot.versionId !== versionId || next.snapshot.placement !== snapshot.placement) throw stale()
      if (analysis.kind === 'extract') {
        if (next.kind !== 'extract' || next.file.sha256 !== analysis.file.sha256 ||
            next.file.mime !== analysis.file.mime || next.file.size !== analysis.file.size) throw stale()
      } else if (next.kind === 'extract' || !sameSummaryDocumentSources(analysis.documents, next.documents)) throw stale()
      signal.throwIfAborted()
    }
    const guarded: Gateway = { async *chat(scope, input) {
      await requireCurrent()
      yield* gateway.chat(scope, input)
    } }
    const scope = { tenantId, requestId }
    if (analysis.kind !== 'extract') {
      const documentText = await readSummaryDocumentText(storage, analysis.documents, signal)
      const result = await analyzeSubmissionText(guarded, kernel.registries, scope, {
        schema, locale, enabled, kind: analysis.kind, values: analysis.values, documentText, signal,
      })
      await requireCurrent()
      return result
    }
    if (!storage) throw new WfError('plugin.unavailable', 'Private attachment storage is unavailable')
    const { rasterize } = prepared
    const pages = await prepareSubmissionDocumentPages(storage, analysis.file, rasterize && (async (...args) => {
      await requireCurrent()
      return rasterize(...args)
    }), signal)
    const result = await extractSubmissionDocument(guarded, kernel.registries, scope, {
      schema, locale, enabled, name: analysis.name, sourceFileKey: analysis.sourceFileKey, pages, signal,
    })
    await requireCurrent()
    return result
  }
}
