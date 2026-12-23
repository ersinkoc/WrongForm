import { createHash } from 'node:crypto'
import { v } from '@oxog/vld'
import { privacyErasureScopeSchema, privacyRequestIdSchema, privacyRequestSchema } from '@wrongform/builder-core'
import { WfError } from '@wrongform/kernel'
import type { InstallationKeySource, SecretStore, SqlExecutor, TenantContentRouter } from '@wrongform/kernel'
import { jsonResponse } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'
import { hasPrivacyErasureHold, recordPrivacyErasureHold } from '../legal-hold/erasure.js'
import { checkRevision, etagHeader, ifMatch, recordTag } from '../tenancy/record-revision.js'
import { tenantManagement } from '../tenancy/tenant-management.js'
import type { TenantManagementKernel } from '../tenancy/tenant-management.js'
import { matchingPages, readPrivacySubject } from './matching.js'
import { createPrivacySubjectHash } from './request-address.js'
import { privacyRequestRow, readPrivacyRequest } from './request-routes.js'

const path = '/api/v1/gdpr-requests/{id}'
const idParameter = { in: 'path', name: 'id', required: true, schema: privacyRequestIdSchema } as const
const headers = { 'Cache-Control': 'no-store' }
const erasureRow = privacyRequestRow.extend({ eventId: v.string().nullable(), resume: v.boolean() })
const storageCount = v.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER)
const matchingBatchSize = 200

async function loadErasure(tx: SqlExecutor, tenantId: string, id: string, lock = false) {
  const [stored] = await tx.query(`
    SELECT id, kind, status, created_at AS "createdAt", completed_at AS "completedAt", erase_event_id AS "eventId",
      erase_applied_at IS NOT NULL AS resume
    FROM core.gdpr_requests WHERE tenant_id = $1 AND id = $2 ${lock ? 'FOR UPDATE' : ''}
  `, [tenantId, id])
  if (!stored) throw new WfError('gdpr.request.not_found', 'The personal data request was not found')
  const { eventId, resume, ...record } = erasureRow.parse(stored)
  if (record.kind !== 'erase') throw new WfError('validation.gdpr_kind', 'The personal data request does not request erasure')
  return { eventId, resume, record: readPrivacyRequest(record) }
}

export function createPrivacyErasureRoutes(kernel: TenantManagementKernel, masterKey: InstallationKeySource,
  secrets: Pick<SecretStore, 'getWithin'>, content?: Pick<TenantContentRouter, 'read' | 'write'>): readonly HttpRoute[] {
  const management = tenantManagement(kernel, 'gdpr:manage', 'session', content)
  const subjectHash = createPrivacySubjectHash(masterKey)

  async function review(tx: SqlExecutor, authority: SqlExecutor, tenantId: string, id: string, current: Awaited<ReturnType<typeof loadErasure>>,
    signal: AbortSignal, retain = false) {
    if (current.resume) {
      const [row] = await tx.query(`
        SELECT count(*)::float8 AS count FROM core.gdpr_erase_targets WHERE tenant_id = $1 AND request_id = $2
      `, [tenantId, id])
      return { etag: recordTag(['privacy-erasure-resume', id, current.eventId]), count: storageCount.parse(row?.count), resume: true }
    }
    const { email, hash: emailHash } = await readPrivacySubject(tx, secrets, subjectHash, tenantId, id, ['recorded', 'failed'], authority)
    const hash = createHash('sha256').update(JSON.stringify(['privacy-erasure', id, current.eventId]))
    let count = 0
    if (retain) await tx.query('DELETE FROM core.gdpr_erase_targets WHERE tenant_id = $1 AND request_id = $2', [tenantId, id])
    for await (const matches of matchingPages(tx, tenantId, email, emailHash, matchingBatchSize, signal)) {
      for (const { id: submissionId, revision } of matches) hash.update(JSON.stringify([submissionId, revision]))
      count += matches.length
      if (retain) await tx.query(`
        INSERT INTO core.gdpr_erase_targets (tenant_id, request_id, submission_id, revision)
        SELECT $1, $2, selected.id, selected.revision
        FROM unnest($3::text[], $4::bigint[]) AS selected(id, revision)
      `, [tenantId, id, matches.map(match => match.id), matches.map(match => match.revision)])
    }
    return { etag: '"' + hash.digest('hex') + '"', count, resume: false }
  }

  return [{
    path: `${path}/erase-scope`, method: 'get', operationId: 'getPrivacyErasureScope', summary: 'Review the response count before anonymizing personal data',
    authentication: 'required', parameters: [idParameter],
    responses: { 200: { description: 'Erasure scope and confirmation revision', schema: privacyErasureScopeSchema, headers: etagHeader } },
    async handler({ request, params }) {
      const id = privacyRequestIdSchema.parse(params.id)
      const { etag, ...scope } = await management.read(async (tx, { tenantId }, _, authority) => {
        const current = await loadErasure(tx, tenantId, id)
        if (current.record.status === 'processing' || current.record.status === 'completed') {
          throw new WfError('conflict.gdpr_erasure_scope', 'This erasure is already processing or completed')
        }
        return review(tx, authority, tenantId, id, current, request.signal)
      })
      return jsonResponse(privacyErasureScopeSchema.parse(scope), 200, { ...headers, ETag: etag })
    },
  }, {
    path: `${path}/erase`, method: 'post', operationId: 'approvePrivacyErasure', summary: 'Anonymize the approved responses and remove their private attachments',
    authentication: 'required', parameters: [idParameter, ifMatch],
    responses: { 202: { description: 'Current erasure request status', schema: privacyRequestSchema },
      409: { description: 'The reviewed scope changed or an active hold prevents erasure' } },
    async handler({ request, params }) {
      const id = privacyRequestIdSchema.parse(params.id)
      const result = await management.mutate(async (tx, { tenantId, actor }, _, authority) => {
        const current = await loadErasure(tx, tenantId, id, true)
        if (current.record.status === 'processing' || current.record.status === 'completed') return current.record
        await tx.query('SAVEPOINT privacy_erasure_review')
        const { etag } = await review(tx, authority, tenantId, id, current, request.signal, true)
        checkRevision(request, etag)
        if (await hasPrivacyErasureHold(tx, tenantId, id)) {
          await tx.query('ROLLBACK TO SAVEPOINT privacy_erasure_review')
          await tx.query('RELEASE SAVEPOINT privacy_erasure_review')
          await recordPrivacyErasureHold(authority, tenantId, id, actor.id)
          return { blocked: true } as const
        }
        await tx.query('RELEASE SAVEPOINT privacy_erasure_review')
        const event = await tx.emit('core.gdpr.erase_requested', {}, { subject: { type: 'gdpr_request', id } })
        await tx.query(`
          UPDATE core.gdpr_requests SET status = 'processing', completed_at = NULL,
            prepared_by = $3, prepared_by_kind = 'user', erase_event_id = $4
          WHERE tenant_id = $1 AND id = $2
        `, [tenantId, id, actor.id, event.id])
        return { ...current.record, status: 'processing', completedAt: null } as const
      })
      if ('blocked' in result) throw new WfError('conflict.legal_hold', 'An active organization hold prevents erasure')
      return jsonResponse(result, 202, headers)
    },
  }]
}
