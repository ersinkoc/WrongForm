import { v } from '@oxog/vld'
import { respondentEditContextSchema, respondentEditSavedSchema } from '@wrongform/builder-core/query'
import { digestOpaqueToken, opaqueTokenSchema, tenantIdSchema, WfError } from '@wrongform/kernel'
import type { DatabasePools, SqlExecutor, WrongformKernel } from '@wrongform/kernel'
import { formIdSchema } from '../../api/schemas/forms.js'
import { completedRemoteValidationSchema, maxRespondentSubmissionBytes, rawRespondentValuesSchema, respondentDatasetSchema,
  respondentEditRemoteValidationSchema, respondentOptionsSchema } from '../../api/schemas/respondent.js'
import { submissionIdSchema } from '../../api/schemas/submissions.js'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpRequest, HttpRoute } from '../../http/route.js'
import { renderRuntimeEditUnavailable } from '../../http/runtime-html.js'
import type { RuntimeSpa } from '../../http/runtime-spa.js'
import { publishedRemoteValidators } from '../respondent/bootstrap.js'
import { executeRemoteValidator, remoteValidatorDefinition } from '../respondent/contribution-executors.js'
import { respondentContributionIpLimit, respondentContributionSessionLimit, unavailableContribution } from '../respondent/published-contributions.js'
import { checkRevision, etagHeader, ifMatch } from '../tenancy/record-revision.js'
import { prepareSubmissionEditOptions, resolveSubmissionEditOptions } from './edit-options.js'
import { buildSubmissionEditContext, readSubmissionEditScope, validateSubmissionEdit } from './edit-scope.js'
import { submissionMetadataColumns, submissionTag, versionedSubmissionMetadataRow, writeSubmissionChanges } from './metadata.js'
import { createSubmissionEngine } from './submission-engine.js'
import { createSubmissionValueValidation } from './submission-validation.js'

const path = '/api/public/v1/edit/{editToken}'
const tokenParameter = { in: 'path', name: 'editToken', required: true, schema: v.string() } as const
const tokenOwner = v.strictObject({ tenantId: tenantIdSchema, id: submissionIdSchema })
const tokenResponse = versionedSubmissionMetadataRow.extend({ formId: formIdSchema, expiresAt: v.date() })
const rateLimit: NonNullable<HttpRoute['rateLimit']> = ({ clientIp }) => ({
  namespace: 'respondent-edit-ip', subject: clientIp ?? 'unavailable', limit: 120, windowMs: 60_000,
})
type EditKernel = Pick<WrongformKernel, 'events' | 'hooks' | 'isCurrentPlugin' | 'listClientBundles' | 'registries' | 'requests'>

function unavailable(): never {
  throw new WfError('auth.unauthenticated', 'The response editing link is not available')
}

async function locate(database: DatabasePools, token: unknown, customDomain?: string) {
  const parsed = opaqueTokenSchema.safeParse(token)
  if (!parsed.success) return unavailable()
  const digest = digestOpaqueToken(parsed.data)
  const [owner] = await database.withPlatform('tenancy', tx => tx.query(`
    SELECT s.tenant_id AS "tenantId", s.id FROM core.submissions s
    JOIN core.tenants t ON t.id = s.tenant_id AND t.status = 'active'
    WHERE s.edit_token_hash = $1 AND s.edit_token_expires_at > statement_timestamp()
      AND s.deleted_at IS NULL AND s.anonymized_at IS NULL AND ($2::text IS NULL OR s.tenant_id = $2)
  `, [digest, customDomain ?? null]))
  if (!owner) return unavailable()
  return { ...tokenOwner.parse(owner), digest }
}
type EditProof = Awaited<ReturnType<typeof locate>>

async function loadEditable(tx: SqlExecutor, { tenantId, id, digest }: EditProof, lock: boolean) {
  const [row] = await tx.query(`
    SELECT ${submissionMetadataColumns}, s.updated_at AS "updatedAt", s.revision::text AS revision,
      s.form_id AS "formId", s.edit_token_expires_at AS "expiresAt"
    FROM core.submissions s
    JOIN core.tenants t ON t.id = s.tenant_id AND t.status = 'active'
    JOIN core.forms f ON f.tenant_id = s.tenant_id AND f.id = s.form_id AND f.deleted_at IS NULL
    JOIN core.workspaces w ON w.tenant_id = f.tenant_id AND w.id = f.workspace_id AND w.archived_at IS NULL
    WHERE s.tenant_id = $1 AND s.id = $2 AND s.edit_token_hash = $3 AND s.edit_token_expires_at > statement_timestamp()
      AND s.deleted_at IS NULL AND s.anonymized_at IS NULL
    ${lock ? 'FOR UPDATE OF s' : ''}
  `, [tenantId, id, digest])
  if (!row) return unavailable()
  const { formId, expiresAt, updatedAt, ...metadata } = tokenResponse.parse(row)
  return { formId, expiresAt, current: { ...metadata, updatedAt: updatedAt.toISOString() } }
}

function editHeaders(etag: string) {
  return { 'Cache-Control': 'no-store', ETag: etag }
}

export function createRespondentEditRoutes(database: DatabasePools, kernel: EditKernel,
  runtime?: Pick<RuntimeSpa, 'renderEdit'>): readonly HttpRoute[] {
  const outbox = kernel.events.outbox
  if (!outbox) throw new WfError('event.outbox_unavailable', 'Response editing requires a transactional outbox')
  const validate = createSubmissionValueValidation(kernel, database)
  async function read({ params, customDomain }: HttpRequest) {
    const proof = await locate(database, params.editToken, customDomain?.tenantId)
    return database.withTenant(proof.tenantId, async tx => {
      const { formId, current, expiresAt } = await loadEditable(tx, proof, false)
      const record = await readSubmissionEditScope(tx, proof.tenantId, formId, proof.id, kernel)
      return { record, expiresAt, etag: submissionTag(current) }
    })
  }
  return [{
    path, method: 'get', operationId: 'readRespondentEdit', summary: 'Load a response using its editing link',
    parameters: [tokenParameter], rateLimit,
    responses: { 200: { description: 'Original published response context', schema: respondentEditContextSchema, headers: etagHeader },
      401: { description: 'Unavailable response editing link' } },
    async handler(event) {
      const { record, expiresAt, etag } = await read(event)
      const context = await buildSubmissionEditContext(record, kernel)
      const remoteValidators = publishedRemoteValidators(record.respondent.form, kernel.registries)
      return jsonResponse(respondentEditContextSchema.parse({ ...context, expiresAt: expiresAt.toISOString(),
        ...(remoteValidators.length > 0 && { remoteValidators }) }), 200, editHeaders(etag))
    },
  }, jsonBodyRoute({
    path, method: 'put', operationId: 'saveRespondentEdit', summary: 'Save a response using its editing link',
    parameters: [tokenParameter, ifMatch], rateLimit, maxBodyBytes: maxRespondentSubmissionBytes,
    body: v.strictObject({ values: rawRespondentValuesSchema }),
    responses: { 200: { description: 'Updated response revision', schema: respondentEditSavedSchema, headers: etagHeader },
      401: { description: 'Unavailable response editing link' }, 409: { description: 'Stale response revision' } },
  }, async ({ request, params, customDomain }, { values }) => {
    const proof = await locate(database, params.editToken, customDomain?.tenantId)
    const { tenantId, id } = proof
    const prepared = await database.withTenant(tenantId, async tx => {
      const { formId, current } = await loadEditable(tx, proof, false)
      checkRevision(request, submissionTag(current))
      return readSubmissionEditScope(tx, tenantId, formId, id, kernel)
    })
    const actor = { kind: 'respondent', id: prepared.respondent.session.id } as const
    const edit = await validateSubmissionEdit(validate, prepared, values, actor, request.signal)
    const { requestId, now } = kernel.requests.require()
    const result = await outbox.transaction({ tenantId, actor, requestId, now }, async tx => {
      const { formId, current, expiresAt } = await loadEditable(tx, proof, true)
      checkRevision(request, submissionTag(current))
      const latest = await readSubmissionEditScope(tx, tenantId, formId, id, kernel)
      if (latest.stamp !== prepared.stamp) throw new WfError('conflict.stale', 'The response context has changed')
      const [window] = await tx.query('SELECT clock_timestamp() < $1 AS open', [expiresAt])
      if (window?.open !== true) return unavailable()
      request.signal.throwIfAborted()
      return edit ? writeSubmissionChanges(tx, { tenantId, actor }, formId, current, [], edit) : current
    })
    return jsonResponse(respondentEditSavedSchema.parse({ updatedAt: result.updatedAt }), 200, editHeaders(submissionTag(result)))
  }), jsonBodyRoute({
    path: '/api/public/v1/edit/{editToken}/options', method: 'post', operationId: 'readRespondentEditOptions',
    summary: 'Load options for the published field using its editing link',
    parameters: [tokenParameter, ifMatch], rateLimit: ({ clientIp }) => respondentContributionIpLimit(clientIp),
    maxBodyBytes: maxRespondentSubmissionBytes, body: respondentDatasetSchema,
    responses: { 200: { description: 'Options available in the original publication', schema: respondentOptionsSchema },
      401: { description: 'Unavailable response editing link' }, 409: { description: 'Stale response revision' } },
  }, async ({ request, params, customDomain }, input) => {
    const proof = await locate(database, params.editToken, customDomain?.tenantId)
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(5_000)])
    const prepared = await database.withTenant(proof.tenantId, async tx => {
      const { formId, current } = await loadEditable(tx, proof, false)
      checkRevision(request, submissionTag(current))
      const record = await readSubmissionEditScope(tx, proof.tenantId, formId, proof.id, kernel)
      const actor = { kind: 'respondent', id: record.respondent.session.id } as const
      return { options: await prepareSubmissionEditOptions(tx, kernel.registries, record, input, signal), actor }
    })
    const options = await resolveSubmissionEditOptions(kernel.requests, prepared.options, prepared.actor, signal)
    return jsonResponse(options, 200, { 'Cache-Control': 'no-store' })
  }), jsonBodyRoute({
    path: '/api/public/v1/edit/{editToken}/remote-validate', method: 'post', operationId: 'validateRespondentEditField',
    summary: 'Run the published field validation using its editing link',
    parameters: [tokenParameter, ifMatch], rateLimit: ({ clientIp }) => respondentContributionIpLimit(clientIp),
    maxBodyBytes: maxRespondentSubmissionBytes, body: respondentEditRemoteValidationSchema,
    responses: { 200: { description: 'Remote validation result', schema: completedRemoteValidationSchema },
      401: { description: 'Unavailable response editing link' }, 404: { description: 'No matching active rule in the original publication' },
      409: { description: 'Stale response revision' }, 422: { description: 'Invalid contribution parameters' },
      429: { description: 'Too many requests' }, 503: { description: 'The published validator is unavailable' } },
  }, async ({ request, params, customDomain, consumeRateLimit }, { path, validatorId, values }) => {
    const proof = await locate(database, params.editToken, customDomain?.tenantId)
    const { tenantId, id } = proof
    const prepared = await database.withTenant(tenantId, async tx => {
      const { formId, current } = await loadEditable(tx, proof, false)
      checkRevision(request, submissionTag(current))
      return readSubmissionEditScope(tx, tenantId, formId, id, kernel)
    })
    const { respondent, enabled, timezone, originalValues } = prepared
    const { session } = respondent
    await consumeRateLimit(respondentContributionSessionLimit(session.id))
    const engine = createSubmissionEngine(respondent, kernel.registries, enabled, timezone, { ...originalValues, ...values })
    const remote = engine.getRemoteRequest(validatorId, path)
    if (!remote || session.lockedKeys.some(key => key === path[0]) || remote.value === null || remote.value === ''
      || (Array.isArray(remote.value) && remote.value.length === 0)) {
      throw new WfError('respondent.rule.not_found', 'The form validation rule was not found')
    }
    const definition = remoteValidatorDefinition(kernel.registries, validatorId)
    if (!definition || !enabled.has(definition.pluginId)) return unavailableContribution()
    const input = definition.paramsSchema.safeParse(remote.params)
    if (!input.success) throw new WfError('validation.remote_params', 'Invalid parameters for the published validation rule')
    const { locale } = session
    const actor = { kind: 'respondent', id: session.id } as const
    const result = await kernel.requests.run({ ...kernel.requests.require(), tenantId, actor, locale },
      () => executeRemoteValidator(definition, input.data, { tenantId, locale }, request.signal))
    return jsonResponse(result, 200, { 'Cache-Control': 'no-store' })
  }), {
    path: '/e/{editToken}', method: 'get', operationId: 'openRespondentEditPage', summary: 'Open the published response editor',
    parameters: [tokenParameter], rateLimit,
    responses: { 200: { description: 'Response editing page' }, 404: { description: 'Response editing link unavailable' },
      503: { description: 'Respondent application unavailable' } },
    async handler(event) {
      try {
        const { record } = await read(event)
        return runtime ? runtime.renderEdit(event, record.respondent) : renderRuntimeEditUnavailable(event, 503)
      } catch (error) {
        if (error instanceof WfError && error.code === 'auth.unauthenticated') return renderRuntimeEditUnavailable(event, 404)
        throw error
      }
    },
  }]
}
