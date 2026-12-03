import { newId, WfError } from '@wrongform/kernel'
import type { DatabasePools, FormSubmissionGuard, SqlExecutor, WrongformKernel } from '@wrongform/kernel'
import { maxRespondentSubmissionBytes, respondentSessionIdSchema, respondentSubmissionReceiptSchema, respondentSubmissionSchema,
  storedSubmissionReceiptSchema } from '../../api/schemas/respondent.js'
import { storedTenantSettings } from '../../api/schemas/tenant-settings.js'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'
import { canonicalJsonHash } from '../canonical-json.js'
import { publishedDatasetRevisions } from '../datasets/respondent-options.js'
import { locateRespondentSession, withLocatedRespondentSession } from '../respondent/session-access.js'
import type { StoredRespondent } from '../respondent/session-access.js'
import { idempotencyKey, readTenantCreationResult, replayCreation } from '../tenancy/creation-requests.js'
import { discardedSubmissionConfirmation, resolveSubmissionConfirmation } from './submission-confirmation.js'
import { createSubmissionEditToken } from './submission-edit-token.js'
import { pinnedSubmissionPlugins } from './submission-engine.js'
import { createSubmissionValidation } from './submission-validation.js'
import { createSubmissionWriter } from './submission-write.js'

type SubmissionKernel = Pick<WrongformKernel, 'events' | 'hooks' | 'isCurrentPlugin' | 'registries' | 'requests'>

async function validationScope(tx: SqlExecutor, respondent: StoredRespondent, kernel: SubmissionKernel) {
  const [tenant] = await tx.query('SELECT settings FROM core.tenants WHERE id = $1 AND status = $2', [respondent.link.tenantId, 'active'])
  if (!tenant) throw new WfError('link.closed', 'The form is not accepting responses')
  const { timezone } = storedTenantSettings.parse(tenant.settings)
  const enabled = await pinnedSubmissionPlugins(tx, respondent, kernel)
  const { verified, session, form } = respondent
  const datasets = await publishedDatasetRevisions(tx, respondent.link.tenantId, form.schema)
  const stamp = canonicalJsonHash({ datasets, timezone, verified, locale: session.locale, nowAnchor: session.nowAnchor,
    lock: form.pluginLock, versionId: form.versionId, title: form.title, values: session.initialValues, lockedKeys: session.lockedKeys, context: session.linkContext })
  return { respondent, timezone, enabled, stamp, datasets }
}

function deviceClass(agent: string | null): 'desktop' | 'tablet' | 'mobile' | undefined {
  if (!agent) return
  const value = agent.slice(0, 512)
  if (/(iPad|Tablet)/iu.test(value) || (/Android/iu.test(value) && !/Mobile/iu.test(value))) return 'tablet'
  return /Mobile|iPhone|Android/iu.test(value) ? 'mobile' : 'desktop'
}

function closedLink(): never {
  throw new WfError('link.closed', 'The form is not accepting responses from this link')
}

export function createRespondentSubmitRoute({ database, kernel, masterKey, publicUrl, guard, rejectedSpam }: {
  readonly database: DatabasePools
  readonly kernel: SubmissionKernel
  readonly masterKey: Uint8Array
  readonly publicUrl: URL
  readonly guard?: FormSubmissionGuard
  readonly rejectedSpam?: () => void
}): HttpRoute {
  const validate = createSubmissionValidation(kernel, guard, database)
  const write = createSubmissionWriter(kernel, masterKey)
  const editTokenFor = createSubmissionEditToken(masterKey)
  return jsonBodyRoute({
    path: '/api/public/v1/sessions/{id}/submit', method: 'post', operationId: 'submitRespondentForm',
    summary: 'Submit responses to a published form', body: respondentSubmissionSchema, maxBodyBytes: maxRespondentSubmissionBytes,
    parameters: [{ in: 'path', name: 'id', required: true, schema: respondentSessionIdSchema }, idempotencyKey],
    rateLimit: ({ clientIp }) => ({ namespace: 'respondent-submit-ip', subject: clientIp ?? 'unavailable', limit: 20, windowMs: 600_000 }),
    responses: {
      200: { description: 'Submission confirmation', schema: respondentSubmissionReceiptSchema },
      401: { description: 'Missing, expired or invalid form session credential' },
      409: { description: 'The form submission has changed or reached its limit' }, 410: { description: 'Closed form link' },
      422: { description: 'The form response failed validation' }, 429: { description: 'Too many requests' },
      503: { description: 'A published form contribution is unavailable' },
    },
  }, async ({ request, params, customDomain }, input) => {
    const id = respondentSessionIdSchema.parse(params.id)
    const { now } = kernel.requests.require()
    const proof = await locateRespondentSession(database, id, request.headers.get('authorization'), now, customDomain?.tenantId)
    const key = request.headers.get('idempotency-key')
    const scope = { tenantId: proof.tenantId, actorId: id, operation: 'submission.create' } as const
    const replayInput = key === null ? [] : [canonicalJsonHash(input)]
    const noStore = { 'Cache-Control': 'no-store' }
    const receiptResponse = ({ editable, ...receipt }: ReturnType<typeof storedSubmissionReceiptSchema.parse>) =>
      jsonResponse({ ...receipt, ...(editable && { editToken: editTokenFor(proof.tenantId, id, receipt.submissionId) }) }, 200, noStore)
    const priorReceipt = (tx: SqlExecutor) => key === null ? undefined
      : readTenantCreationResult(tx, scope, key, replayInput, storedSubmissionReceiptSchema)
    const prepared = await withLocatedRespondentSession(database, proof, now, async (tx, respondent, linkAtLimit) => {
      const prior = await priorReceipt(tx)
      if (prior) return { prior } as const
      if (linkAtLimit) return closedLink()
      return validationScope(tx, respondent, kernel)
    }, key !== null)
    if ('prior' in prepared) return receiptResponse(prepared.prior)

    const result = await validate(input, prepared.respondent, prepared.timezone, prepared.enabled, request.signal, prepared.datasets)
    if (result.kind === 'discarded') {
      rejectedSpam?.()
      return jsonResponse({ submissionId: newId('sub'), number: 1, confirmation: discardedSubmissionConfirmation(prepared.respondent) }, 200, noStore)
    }

    const device = deviceClass(request.headers.get('user-agent'))
    const commitTime = new Date()
    const receipt = await withLocatedRespondentSession(database, proof, commitTime, async (tx, respondent, linkAtLimit) => {
      const prior = await priorReceipt(tx)
      if (prior) return prior
      if (linkAtLimit) return closedLink()
      const current = await validationScope(tx, respondent, kernel)
      if (current.stamp !== prepared.stamp) throw new WfError('conflict.submission_stale', 'The form session changed while validating')
      return replayCreation(tx, scope, key, replayInput, storedSubmissionReceiptSchema, async () => {
        const saved = await write(tx, respondent, { values: result.values, elapsedMs: result.elapsedMs, now: commitTime, ...(device && { device }) })
        const confirmation = resolveSubmissionConfirmation({ respondent, registries: kernel.registries,
          enabled: current.enabled, timezone: current.timezone, saved, publicUrl, values: result.values, restoreContributions: result.restoreContributions })
        return { submissionId: saved.id, number: saved.number, confirmation, editable: saved.editable }
      })
    }, key !== null)
    return receiptResponse(receipt)
  })
}
