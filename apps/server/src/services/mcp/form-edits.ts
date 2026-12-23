import { createHmac, createSecretKey, hkdfSync, timingSafeEqual } from 'node:crypto'
import { v } from '@oxog/vld'
import { diff, opSchema } from '@wrongform/builder-core'
import { currentKey, newId, WfError } from '@wrongform/kernel'
import type {
  InstallationKeySource, McpApplyFormChangesInput, McpFormChanges, McpFormProposalInput, TenantContentRouter,
  WrongformKernel,
} from '@wrongform/kernel'
import { draftRequestSchema } from '../../api/schemas/drafts.js'
import { canonicalJsonHash } from '../canonical-json.js'
import { createDraftService } from '../drafts/draft-service.js'
import { mcpToolOutcome } from './form-authoring.js'
import { projectSchema, sensitiveNodeIds } from './form-snapshots.js'

type Kernel = Pick<WrongformKernel, 'requests' | 'events' | 'hooks' | 'registries' | 'enabledTenantPlugins'>
const operationList = v.array(opSchema).min(1).max(128)
const confirmationSchema = v.strictObject({
  tenantId: v.string(), actorId: v.string(), formId: v.string(),
  transactionId: v.string(), operationHash: v.string().regex(/^[a-f0-9]{64}$/u),
  revision: v.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  expiresAt: v.number().int().positive(),
})
const lifetime = 30 * 60 * 1000

function parseOperations(input: McpFormChanges) {
  const ops = operationList.safeParse(input.operations)
  if (!ops.success) throw new WfError('validation.failed', 'The proposal contains invalid operations')
  return { ops: ops.data, ...(input.label !== undefined && { label: input.label }) }
}

function reviewRequest(transactionId: string, revision: number, input: ReturnType<typeof parseOperations>) {
  const request = draftRequestSchema.safeParse({
    baseRev: revision,
    tx: { txId: transactionId, source: 'mcp', mode: 'exact', ...(input.label !== undefined && { label: input.label }),
      ops: input.ops.map((op, index) => ({ opId: transactionId + ':' + (index + 1), op })) },
  })
  if (!request.success) throw new WfError('validation.failed', 'Invalid proposal transaction')
  return request.data
}

export function createMcpFormEdits(kernel: Kernel, masterKey: InstallationKeySource,
  content?: Pick<TenantContentRouter, 'read' | 'write'>) {
  const drafts = createDraftService(kernel, content)
  const key = createSecretKey(hkdfSync('sha256', currentKey(masterKey), '', 'wrongform/mcp-form-review/v1', 32))
  const signature = (payload: string) => createHmac('sha256', key).update(payload).digest()

  function identity(formId: string) {
    const { tenantId, actor, now } = kernel.requests.require()
    if (!tenantId || actor?.kind !== 'apiKey') throw new WfError('auth.forbidden', 'A tenant API key is required')
    return { tenantId, actorId: actor.id, formId, now: now.getTime() }
  }

  function verify(token: string, binding: ReturnType<typeof identity>, operations: ReturnType<typeof parseOperations>) {
    const parts = /^([A-Za-z0-9_-]{1,1400})\.([A-Za-z0-9_-]{43})$/u.exec(token)
    const invalid = () => new WfError('validation.mcp_confirmation', 'The confirmation or proposed operations are invalid')
    if (!parts?.[1] || !parts[2]) throw invalid()
    const proof = Buffer.from(parts[2], 'base64url')
    if (proof.toString('base64url') !== parts[2] || !timingSafeEqual(proof, signature(parts[1]))) throw invalid()
    const claims = confirmationSchema.parse(JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf-8')))
    if (claims.tenantId !== binding.tenantId || claims.actorId !== binding.actorId || claims.formId !== binding.formId ||
      claims.operationHash !== canonicalJsonHash(operations)) throw invalid()
    if (claims.expiresAt <= binding.now) throw new WfError('validation.mcp_confirmation_expired', 'The form change confirmation has expired')
    return claims
  }

  return {
    proposeFormChanges(input: McpFormProposalInput) {
      return mcpToolOutcome(async () => {
        const { tenantId, actorId, formId, now } = identity(input.formId)
        const revision = input.expectedDraftRev
        const operations = parseOperations(input)
        const transactionId = newId('tx')
        const { before, after } = await drafts.previewMcpTransaction(formId, reviewRequest(transactionId, revision, operations))
        const hidden = new Set([...sensitiveNodeIds(before), ...sensitiveNodeIds(after)])
        const changes = diff(projectSchema(before, hidden).schema, projectSchema(after, hidden).schema)
        const expiresAt = now + lifetime
        const confirmation = { tenantId, actorId, formId, transactionId, operationHash: canonicalJsonHash(operations), revision, expiresAt }
        const payload = Buffer.from(JSON.stringify(confirmation)).toString('base64url')
        return { confirmation: payload + '.' + signature(payload).toString('base64url'), expiresAt: new Date(expiresAt).toISOString(),
          expectedDraftRev: revision, changes, redacted: hidden.size > 0 }
      })
    },
    applyFormChanges(input: McpApplyFormChangesInput) {
      return mcpToolOutcome(async () => {
        const binding = identity(input.formId)
        const operations = parseOperations(input)
        const { transactionId, revision } = verify(input.confirmation, binding, operations)
        const receipt = await drafts.submitTransaction(binding.formId, reviewRequest(transactionId, revision, operations), input.idempotencyKey, true)
        const failure = receipt.rejected[0]
        if (failure) {
          if (failure.code === 'revision_changed') throw new WfError('conflict.stale', 'The form draft has changed')
          throw new WfError('conflict.mcp_proposal_changed', 'The proposed operations no longer apply exactly')
        }
        return { formId: binding.formId, draftRev: receipt.rev, applied: receipt.applied.length }
      })
    },
  }
}
