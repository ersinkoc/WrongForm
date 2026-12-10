import { v } from '@oxog/vld'
import { respondentEditContextSchema, respondentEditSavedSchema, submissionCorrectionIdSchema } from '@wrongform/builder-core/query'
import { appendAudit, createOpaqueToken, digestOpaqueToken, newId, opaqueTokenSchema, WfError } from '@wrongform/kernel'
import type { DatabasePools, SqlExecutor, TenantContentRouter, WrongformKernel } from '@wrongform/kernel'
import type { StepResult } from '@wrongform/workflow-engine'
import { formIdSchema } from '../../api/schemas/forms.js'
import { completedRemoteValidationSchema, maxRespondentSubmissionBytes, rawRespondentValuesSchema, respondentDatasetSchema,
  respondentEditRemoteValidationSchema, respondentOptionsSchema } from '../../api/schemas/respondent.js'
import { submissionIdSchema } from '../../api/schemas/submissions.js'
import { jsonBodyRoute, jsonResponse, readLimitedText } from '../../http/json.js'
import type { HttpRequest, HttpRoute } from '../../http/route.js'
import { renderRuntimeEditUnavailable } from '../../http/runtime-html.js'
import type { RuntimeSpa } from '../../http/runtime-spa.js'
import { readRuntimeContent } from '../links/access-link.js'
import { publishedRemoteValidators } from '../respondent/bootstrap.js'
import { hasVerifiedResponseEmail } from './verified-email.js'
import { executeRemoteValidator, remoteValidatorDefinition } from '../respondent/contribution-executors.js'
import { respondentContributionIpLimit, respondentContributionSessionLimit, unavailableContribution } from '../respondent/published-contributions.js'
import { checkRevision, etagHeader, ifMatch } from '../tenancy/record-revision.js'
import { completeWorkflowReview, lockWorkflowReview } from '../workflow/review-completion.js'
import type { InvokeWorkflowStep } from '../workflow/runtime.js'
import { correctionFields, openCorrectionWorkflowReview } from './corrections.js'
import { prepareSubmissionEditOptions, resolveSubmissionEditOptions } from './edit-options.js'
import { locateEditPlacement } from './edit-location.js'
import type { EditPlacement } from './edit-location.js'
import { buildSubmissionEditContext, protectSubmissionEdit, readSubmissionEditScope, validateSubmissionEdit } from './edit-scope.js'
import { submissionMetadataColumns, submissionTag, versionedSubmissionMetadataRow, writeSubmissionChanges } from './metadata.js'
import type { createProtectedResponseValues } from './protected-values.js'
import { hasPublishedTenantScripts, publishedTenantContributions, readPublishedTenantScripts } from '../scripts/published-functions.js'
import { createSubmissionEngine } from './submission-engine.js'
import { createSubmissionValueValidation } from './submission-validation.js'

const path = '/api/public/v1/edit/{editToken}'
const bearerPath = '/api/public/v1/response-edit'
const tokenParameter = { in: 'path', name: 'editToken', required: true, schema: v.string() } as const
const tokenOwner = v.strictObject({ id: submissionIdSchema, correctionId: submissionCorrectionIdSchema.nullable() })
const correctionOwner = v.strictObject({ id: submissionIdSchema, correctionId: submissionCorrectionIdSchema, recipient: v.string(),
  authorizationDigest: v.string().nullable(), canAuthorize: v.boolean() })
const compoundEditToken = v.string().regex(/^[A-Za-z0-9_-]{43}\.[A-Za-z0-9_-]{43}$/u)
const tokenResponse = v.strictObject({ ...versionedSubmissionMetadataRow.shape, formId: formIdSchema, workspaceId: v.string(), expiresAt: v.date(),
  correctionNote: v.string().nullable(), correctionFields: v.array(v.string()).nullable(),
})
const rateLimit: NonNullable<HttpRoute['rateLimit']> = ({ clientIp }) => ({
  namespace: 'respondent-edit-ip', subject: clientIp ?? 'unavailable', limit: 120, windowMs: 60_000,
})
type EditKernel = Pick<WrongformKernel, 'events' | 'hooks' | 'isCurrentPlugin' | 'listClientBundles' | 'registries' | 'requests'>

function unavailable(): never {
  throw new WfError('auth.unauthenticated', 'The response editing link is not available')
}

function editCredential({ params, request }: HttpRequest) {
  return params.editToken ?? /^Bearer ([^\s,]+)$/iu.exec(request.headers.get('authorization') ?? '')?.[1]
}

type EditProof = EditPlacement & { readonly digest: string } & v.infer<typeof tokenOwner>

function editTokenParts(raw: unknown) {
  const ordinary = opaqueTokenSchema.safeParse(raw)
  if (ordinary.success) return { token: ordinary.data, locator: ordinary.data, compound: false }
  const combined = compoundEditToken.safeParse(raw)
  if (!combined.success) return unavailable()
  const locator = opaqueTokenSchema.safeParse(combined.data.slice(0, 43))
  if (!locator.success) return unavailable()
  return { token: combined.data, locator: locator.data, compound: true }
}

async function resolveProof(tx: SqlExecutor, placement: EditPlacement, digest: string, locatorDigest: string, compound: boolean): Promise<EditProof> {
  const candidates = compound ? await tx.query(`
    SELECT submission_id AS id, id AS "correctionId" FROM core.submission_correction_requests
    WHERE tenant_id = $1 AND token_digest = $2 AND editor_digest = $3
      AND completed_at IS NULL AND expires_at > clock_timestamp() AND authorization_expires_at > clock_timestamp()
  `, [placement.tenantId, locatorDigest, digest]) : await tx.query(`
    SELECT id, NULL::text AS "correctionId" FROM core.submissions
    WHERE tenant_id = $1 AND edit_token_hash = $2 AND edit_token_expires_at > statement_timestamp()
  `, [placement.tenantId, digest])
  if (candidates.length !== 1) return unavailable()
  return { ...placement, ...tokenOwner.parse(candidates[0]), digest }
}

async function findCorrection(tx: SqlExecutor, tenantId: string, locatorDigest: string, lock: boolean) {
  const [row] = await tx.query(`
    SELECT s.id, c.id AS "correctionId", s.verified_email_hash AS recipient,
      c.authorization_digest AS "authorizationDigest",
      COALESCE(c.authorization_expires_at > clock_timestamp(), false) AS "canAuthorize"
    FROM core.submission_correction_requests c
    JOIN core.submissions s ON s.tenant_id = c.tenant_id AND s.id = c.submission_id
    JOIN core.forms f ON f.tenant_id = s.tenant_id AND f.id = s.form_id AND f.deleted_at IS NULL
    JOIN core.workspaces w ON w.tenant_id = f.tenant_id AND w.id = f.workspace_id AND w.archived_at IS NULL
    WHERE c.tenant_id = $1 AND c.token_digest = $2 AND c.completed_at IS NULL AND c.expires_at > clock_timestamp()
      AND s.deleted_at IS NULL AND s.anonymized_at IS NULL AND (${hasVerifiedResponseEmail})
      AND (c.workflow_task_id IS NULL OR (f.status <> 'archived' AND ${openCorrectionWorkflowReview}))
    ${lock ? 'FOR UPDATE OF c' : ''}
  `, [tenantId, locatorDigest])
  if (!row) return unavailable()
  return correctionOwner.parse(row)
}

async function loadEditable(tx: SqlExecutor, { tenantId, id, digest, correctionId }: EditProof, lock: boolean, authority: SqlExecutor) {
  const [row] = await tx.query(`
    SELECT ${submissionMetadataColumns}, s.updated_at AS "updatedAt", s.revision::text AS revision,
      s.form_id AS "formId", f.workspace_id AS "workspaceId", CASE WHEN c.id IS NULL THEN s.edit_token_expires_at ELSE LEAST(c.expires_at, c.authorization_expires_at) END AS "expiresAt",
      c.note AS "correctionNote", c.field_keys AS "correctionFields"
    FROM core.submissions s
    JOIN core.tenants t ON t.id = s.tenant_id AND t.status = 'active'
    JOIN core.forms f ON f.tenant_id = s.tenant_id AND f.id = s.form_id AND f.deleted_at IS NULL
    JOIN core.workspaces w ON w.tenant_id = f.tenant_id AND w.id = f.workspace_id AND w.archived_at IS NULL
    LEFT JOIN core.submission_correction_requests c ON c.tenant_id = s.tenant_id AND c.submission_id = s.id AND c.id = $4
    WHERE s.tenant_id = $1 AND s.id = $2 AND s.deleted_at IS NULL AND s.anonymized_at IS NULL
      AND (($4::text IS NULL AND s.edit_token_hash = $3 AND s.edit_token_expires_at > statement_timestamp())
        OR (c.editor_digest = $3 AND c.completed_at IS NULL AND c.expires_at > clock_timestamp()
          AND c.authorization_expires_at > clock_timestamp()
          AND ${hasVerifiedResponseEmail}
          AND (c.workflow_task_id IS NULL OR (f.status <> 'archived' AND ${openCorrectionWorkflowReview}))))
    ${lock ? 'FOR UPDATE OF s' : ''}
  `, [tenantId, id, digest, correctionId])
  if (!row) return unavailable()
  const { formId, workspaceId, expiresAt, updatedAt, correctionNote, correctionFields, ...metadata } = tokenResponse.parse(row)
  if (tx !== authority) {
    const [workspace] = await authority.query(`SELECT id FROM core.workspaces
      WHERE tenant_id = $1 AND id = $2 AND archived_at IS NULL FOR SHARE`, [tenantId, workspaceId])
    if (!workspace) return unavailable()
  }
  const correction = correctionId !== null && correctionNote !== null
    ? { note: correctionNote, selected: correctionFields } : undefined
  return { formId, expiresAt, correction, current: { ...metadata, updatedAt: updatedAt.toISOString() } }
}

function requireCorrectionKeys(allowed: ReadonlySet<string> | undefined, keys: readonly (string | number | undefined)[]) {
  if (!allowed) return
  const rejected = keys.filter(key => typeof key !== 'string' || !allowed.has(key))
  if (!rejected.length) return
  const code = 'validation.correction_scope'
  const message = 'Only the requested response fields can change'
  throw new WfError(code, message, { issues: rejected.map(key => ({ code, message, path: key === undefined ? [] : [key] })) })
}

async function finishCorrection(tx: SqlExecutor, { tenantId, id, correctionId, digest }: EditProof, actorId: string) {
  if (correctionId === null) return
  const [completed] = await tx.query(`UPDATE core.submission_correction_requests
    SET completed_at = statement_timestamp()
    WHERE tenant_id = $1 AND submission_id = $2 AND id = $3
      AND completed_at IS NULL AND expires_at > clock_timestamp()
      AND editor_digest = $4 AND authorization_expires_at > clock_timestamp()
    RETURNING completed_at`, [tenantId, id, correctionId, digest])
  if (!completed) return unavailable()
  await tx.query(`INSERT INTO core.submission_events (id, tenant_id, submission_id, type, actor, data, created_at)
    VALUES ($1,$2,$3,'correction_completed',$4::jsonb,$5::jsonb,statement_timestamp())`,
  [newId('evt'), tenantId, id, { type: 'respondent', id: actorId }, { correctionId }])
}

function editHeaders(etag: string) {
  return { 'Cache-Control': 'no-store', ETag: etag }
}

export function createRespondentEditRoutes(database: DatabasePools, kernel: EditKernel,
  runtime?: Pick<RuntimeSpa, 'renderEdit' | 'renderCorrectionAccess'>, invokeWorkflow?: (input: InvokeWorkflowStep) => Promise<StepResult | undefined>,
  protection?: ReturnType<typeof createProtectedResponseValues>,
  content?: Pick<TenantContentRouter, 'read' | 'write'>): readonly HttpRoute[] {
  const outbox = kernel.events.outbox
  if (!outbox) throw new WfError('event.outbox_unavailable', 'Response editing requires a transactional outbox')
  const validationDatabase: Pick<DatabasePools, 'withTenant'> = content
    ? { withTenant: (tenantId, run) => readRuntimeContent(database, tenantId, content, run) }
    : database
  const validate = createSubmissionValueValidation(kernel, validationDatabase)

  async function withPlacement<Result>(authority: SqlExecutor, { tenantId, target }: EditPlacement,
    run: (tx: SqlExecutor, authority: SqlExecutor) => Promise<Result>) {
    const [current] = await authority.query(`SELECT db_target FROM core.tenants
      WHERE id = $1 AND status = 'active' FOR SHARE`, [tenantId])
    if (current?.db_target !== target) return unavailable()
    return content ? content.write(tenantId, authority, tx => run(tx, authority)) : run(authority, authority)
  }

  async function withLocator<Result>(locator: string, tenantScope: string | undefined,
    run: (tx: SqlExecutor, authority: SqlExecutor, placement: EditPlacement, locatorDigest: string) => Promise<Result>) {
    const locatorDigest = digestOpaqueToken(locator)
    const placement = await database.withPlatform('tenancy', sql =>
      locateEditPlacement(sql, locator, locatorDigest, tenantScope ?? null, content !== undefined))
    if (!placement) return unavailable()
    return database.withTenant(placement.tenantId, authority => withPlacement(authority, placement,
      (tx, current) => run(tx, current, placement, locatorDigest)))
  }

  async function withToken<Result>(raw: unknown, tenantScope: string | undefined,
    run: (tx: SqlExecutor, authority: SqlExecutor, proof: EditProof) => Promise<Result>) {
    const { token, locator, compound } = editTokenParts(raw)
    const digest = digestOpaqueToken(token)
    return withLocator(locator, tenantScope, async (tx, authority, placement, locatorDigest) =>
      run(tx, authority, await resolveProof(tx, placement, digest, locatorDigest, compound)))
  }

  async function readRecord(tx: SqlExecutor, { tenantId, id }: EditProof, formId: string, authority: SqlExecutor) {
    const record = await readSubmissionEditScope(tx, tenantId, formId, id, kernel, { authority, ...(protection && { reader: protection }) })
    if (record.protectedStorage) {
      await appendAudit(authority, { tenantId, actor: { type: 'respondent', id: record.respondent.session.id },
        action: 'submission.sensitive_read', subject: { type: 'submission', id }, data: {}, occurredAt: kernel.requests.require().now.toISOString() })
    }
    return record
  }
  async function scope(tx: SqlExecutor, authority: SqlExecutor, proof: EditProof, revision?: Request) {
    const { formId, current, expiresAt, correction } = await loadEditable(tx, proof, protection !== undefined, authority)
    const etag = submissionTag(current)
    if (revision) checkRevision(revision, etag)
    if (protection) {
      const [window] = await tx.query('SELECT clock_timestamp() < $1 AS open', [expiresAt])
      if (window?.open !== true) return unavailable()
    }
    const record = await readRecord(tx, proof, formId, authority)
    if (!correction) return { record, expiresAt, etag, correction: undefined }
    const published = correctionFields(record)
    const allowed = new Set(correction.selected?.filter(key => published.has(key)) ?? published.keys())
    return { record, expiresAt, etag, correction: { note: correction.note, allowed, limited: correction.selected !== null } }
  }
  async function read(event: HttpRequest, credential = editCredential(event)) {
    return withToken(credential, event.customDomain?.tenantId, async (tx, authority, proof) => {
      const current = await scope(tx, authority, proof)
      const scripts = await readPublishedTenantScripts(tx, proof.tenantId, current.record.respondent.scriptLock)
      return { ...current, scripts }
    })
  }
  async function renderEditor(event: HttpRequest, credential?: string) {
    const { record, scripts } = await read(event, credential)
    if (!runtime) return renderRuntimeEditUnavailable(event, 503)
    if (hasPublishedTenantScripts(scripts)) event.allowPublishedWasm?.()
    return runtime.renderEdit(event, record.respondent, credential)
  }
  const legacy: readonly HttpRoute[] = [{
    path, method: 'get', operationId: 'readRespondentEdit', summary: 'Load a response using its editing link',
    parameters: [tokenParameter], rateLimit,
    responses: { 200: { description: 'Original published response context', schema: respondentEditContextSchema, headers: etagHeader },
      401: { description: 'Unavailable response editing link' } },
    async handler(event) {
      const { record, expiresAt, etag, correction, scripts } = await read(event)
      const context = await buildSubmissionEditContext(record, kernel)
      const remoteValidators = publishedRemoteValidators(record.respondent.form, kernel.registries)
      return jsonResponse(respondentEditContextSchema.parse({ ...context, expiresAt: expiresAt.toISOString(),
        ...(remoteValidators.length > 0 && { remoteValidators }),
        ...(scripts.functions.length > 0 && { tenantScripts: scripts.functions }),
        ...(scripts.validators.length > 0 && { tenantValidatorScripts: scripts.validators }),
        ...(correction && { correction: { note: correction.note, fieldKeys: [...correction.allowed] } }) }), 200, editHeaders(etag))
    },
  }, jsonBodyRoute({
    path: '/api/public/v1/edit/{editToken}/authorize', method: 'post', operationId: 'authorizeEmailedCorrection',
    summary: 'Exchange the emailed response correction proof', parameters: [tokenParameter], rateLimit,
    maxBodyBytes: 512, body: v.strictObject({}),
    responses: { 200: { description: 'Short-lived editing credential', schema: v.strictObject({ editToken: compoundEditToken }) },
      401: { description: 'Correction proof unavailable' } },
  }, async event => {
    const { token, locator, compound } = editTokenParts(editCredential(event))
    if (!compound) return unavailable()
    const editToken = locator + '.' + createOpaqueToken()
    await withLocator(locator, event.customDomain?.tenantId, async (tx, _authority, { tenantId }, locatorDigest) => {
      const current = await findCorrection(tx, tenantId, locatorDigest, true)
      const [exchanged] = await tx.query(`
        UPDATE core.submission_correction_requests SET authorization_digest = NULL, editor_digest = $4
        WHERE tenant_id = $1 AND id = $2 AND authorization_digest = $3 AND completed_at IS NULL
          AND expires_at > clock_timestamp() AND authorization_expires_at > clock_timestamp()
        RETURNING id
      `, [tenantId, current.correctionId, digestOpaqueToken(token), digestOpaqueToken(editToken)])
      if (!exchanged) return unavailable()
    })
    return jsonResponse({ editToken }, 200, { 'Cache-Control': 'no-store' })
  }), jsonBodyRoute({
    path: '/api/public/v1/edit/{editToken}/refresh', method: 'post', operationId: 'refreshEmailedCorrection',
    summary: 'Request another authorization for an open correction', parameters: [tokenParameter],
    rateLimit: ({ clientIp }) => ({ namespace: 'correction-recovery-ip', subject: clientIp ?? 'unavailable', limit: 30, windowMs: 3_600_000 }),
    maxBodyBytes: 512, body: v.strictObject({}),
    responses: { 204: { description: 'Recovery request accepted' }, 429: { description: 'Too many recovery requests' } },
  }, async event => {
    const { customDomain, consumeRateLimit, requestId } = event
    const locator = opaqueTokenSchema.safeParse(editCredential(event))
    if (locator.success) {
      await withLocator(locator.data, customDomain?.tenantId, async (tx, _authority, { tenantId }, locatorDigest) => {
        const { id, correctionId, recipient } = await findCorrection(tx, tenantId, locatorDigest, true)
        const windowMs = 3_600_000
        await consumeRateLimit({ namespace: 'correction-recovery-task', subject: correctionId, limit: 3, windowMs })
        await consumeRateLimit({ namespace: 'correction-recovery-recipient', subject: recipient, limit: 3, windowMs })
        const events = outbox.bind(tx, { tenantId, requestId, now: kernel.requests.require().now, actor: { kind: 'system' } })
        await events.emit('core.notify_correction_requested', { correctionId }, { subject: { type: 'submission', id } })
      }).catch((error: unknown) => {
        if (!(error instanceof WfError) || error.code !== 'auth.unauthenticated') throw error
      })
    }
    return new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } })
  }), jsonBodyRoute({
    path, method: 'put', operationId: 'saveRespondentEdit', summary: 'Save a response using its editing link',
    parameters: [tokenParameter, ifMatch], rateLimit, maxBodyBytes: maxRespondentSubmissionBytes,
    body: v.strictObject({ values: rawRespondentValuesSchema }),
    responses: { 200: { description: 'Updated response revision', schema: respondentEditSavedSchema, headers: etagHeader },
      401: { description: 'Unavailable response editing link' }, 409: { description: 'Stale response revision' } },
  }, async (event, { values }) => {
    const { request, customDomain } = event
    const { proof, record: prepared, correction } = await withToken(editCredential(event), customDomain?.tenantId, async (tx, authority, proof) =>
      ({ proof, ...await scope(tx, authority, proof, request) }))
    const { tenantId, id } = proof
    requireCorrectionKeys(correction?.allowed, Object.keys(values))
    const actor = { kind: 'respondent', id: prepared.respondent.session.id } as const
    const edit = await validateSubmissionEdit(validate, prepared, values, actor, request.signal)
    if (correction) {
      if (!edit) throw new WfError('validation.correction_no_changes', 'Change an answer before completing this request')
      if (correction.limited) requireCorrectionKeys(correction.allowed, edit.changes.map(change => change.key))
    }
    const { requestId, now } = kernel.requests.require()
    const origin = { tenantId, actor, requestId, now }
    const result = await outbox.transaction(origin, primary => withPlacement(primary, proof, async (content, authority) => {
      const tx = content === primary ? primary : outbox.bind(content, origin)
      const review = proof.correctionId && await lockWorkflowReview(tx, tenantId, id, proof.correctionId)
      if (review && !invokeWorkflow) return unavailable()
      const { formId, current, expiresAt } = await loadEditable(tx, proof, true, authority)
      checkRevision(request, submissionTag(current))
      const [window] = await tx.query('SELECT clock_timestamp() < $1 AS open', [expiresAt])
      if (window?.open !== true) return unavailable()
      const latest = await readRecord(tx, proof, formId, authority)
      if (latest.stamp !== prepared.stamp) throw new WfError('conflict.stale', 'The response context has changed')
      request.signal.throwIfAborted()
      if (!edit) return current
      const preparedEdit = await protectSubmissionEdit(tx, id, latest, edit, protection, authority)
      const result = await writeSubmissionChanges(tx, { tenantId, actor }, formId, current, [], preparedEdit)
      await finishCorrection(tx, proof, actor.id)
      if (review && invokeWorkflow) await completeWorkflowReview(tx, review, id, actor.id, now, request.signal, invokeWorkflow)
      return result
    }))
    return jsonResponse(respondentEditSavedSchema.parse({ updatedAt: result.updatedAt }), 200, editHeaders(submissionTag(result)))
  }), jsonBodyRoute({
    path: '/api/public/v1/edit/{editToken}/options', method: 'post', operationId: 'readRespondentEditOptions',
    summary: 'Load options for the published field using its editing link',
    parameters: [tokenParameter, ifMatch], rateLimit: ({ clientIp }) => respondentContributionIpLimit(clientIp),
    maxBodyBytes: maxRespondentSubmissionBytes, body: respondentDatasetSchema,
    responses: { 200: { description: 'Options available in the original publication', schema: respondentOptionsSchema },
      401: { description: 'Unavailable response editing link' }, 409: { description: 'Stale response revision' } },
  }, async (event, input) => {
    const { request, customDomain } = event
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(5_000)])
    const prepared = await withToken(editCredential(event), customDomain?.tenantId, async (tx, authority, proof) => {
      const { record, correction } = await scope(tx, authority, proof, request)
      requireCorrectionKeys(correction?.allowed, [input.path[0], ...Object.keys(input.values)])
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
  }, async (event, { path, validatorId, values }) => {
    const { request, customDomain, consumeRateLimit } = event
    const { tenantId, record, correction } = await withToken(editCredential(event), customDomain?.tenantId, async (tx, authority, proof) =>
      ({ tenantId: proof.tenantId, ...await scope(tx, authority, proof, request) }))
    requireCorrectionKeys(correction?.allowed, [path[0], ...Object.keys(values)])
    const { respondent, enabled, timezone, originalValues } = record
    const { session } = respondent
    await consumeRateLimit(respondentContributionSessionLimit(session.id))
    const pinned = respondent.scriptLock && await publishedTenantContributions(validationDatabase, tenantId, respondent.scriptLock)
    const engine = createSubmissionEngine({ ...respondent, ...(pinned && { tenantScripts: pinned }) },
      kernel.registries, enabled, timezone, { ...originalValues, ...values })
    const remote = engine.getRemoteRequest(validatorId, path)
    pinned?.assertAvailable(engine.getState().diagnostics)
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
    scriptPolicy: 'published-form',
    parameters: [tokenParameter], rateLimit,
    responses: { 200: { description: 'Response editing page' }, 404: { description: 'Response editing link unavailable' },
      503: { description: 'Respondent application unavailable' } },
    async handler(event) {
      try {
        return await renderEditor(event)
      } catch (error) {
        if (!(error instanceof WfError) || error.code !== 'auth.unauthenticated') throw error
        try {
          const { token, locator, compound } = editTokenParts(event.params.editToken)
          const canAuthorize = await withLocator(locator, event.customDomain?.tenantId,
            async (tx, _authority, { tenantId }, digest) => {
              const correction = await findCorrection(tx, tenantId, digest, false)
              return compound && correction.canAuthorize && correction.authorizationDigest === digestOpaqueToken(token)
            })
          return runtime ? runtime.renderCorrectionAccess(event, canAuthorize) : renderRuntimeEditUnavailable(event, 503)
        } catch (recoveryError) {
          if (recoveryError instanceof WfError && recoveryError.code === 'auth.unauthenticated') return renderRuntimeEditUnavailable(event, 404)
          throw recoveryError
        }
      }
    },
  }]
  const bearerRoutes = legacy.filter(route => route.path.startsWith(path)).map((route): HttpRoute => ({
    ...route,
    path: `${bearerPath}${route.path.slice(path.length)}`,
    operationId: `${route.operationId}WithBearer`,
    parameters: route.parameters?.filter(parameter => parameter.in !== 'path') ?? [],
  }))
  return [{
    path: '/e/review', method: 'get', operationId: 'openCorrectionReviewPage', summary: 'Open the response correction review page',
    responses: { 200: { description: 'Response correction review page' }, 503: { description: 'Respondent application unavailable' } },
    handler: event => runtime ? runtime.renderCorrectionAccess(event, true) : renderRuntimeEditUnavailable(event, 503),
  }, {
    path: '/e/editor', method: 'post', operationId: 'openRespondentEditDocument', summary: 'Open the authorized response editor document',
    scriptPolicy: 'published-form', rateLimit,
    responses: { 200: { description: 'Response editing page' }, 404: { description: 'Response editing link unavailable' },
      503: { description: 'Respondent application unavailable' } },
    async handler(event) {
      const { request, customDomain } = event
      const origin = customDomain?.origin ?? new URL(request.url).origin
      const requestOrigin = request.headers.get('origin')
      const sameOrigin = requestOrigin === origin ||
        (requestOrigin === 'null' && request.headers.get('sec-fetch-site') === 'same-origin')
      const mediaType = request.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase()
      if (!sameOrigin || mediaType !== 'application/x-www-form-urlencoded') {
        return renderRuntimeEditUnavailable(event, 404)
      }
      const proofs = new URLSearchParams(await readLimitedText(request, 512)).getAll('proof')
      const proof = proofs[0]
      if (proofs.length !== 1 || !proof) return renderRuntimeEditUnavailable(event, 404)
      try {
        return await renderEditor(event, proof)
      } catch (error) {
        if (error instanceof WfError && error.code === 'auth.unauthenticated') return renderRuntimeEditUnavailable(event, 404)
        throw error
      }
    },
  }, ...bearerRoutes, ...legacy]
}
