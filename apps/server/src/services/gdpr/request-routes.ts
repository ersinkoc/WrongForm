import { v } from '@oxog/vld'
import { createPrivacyRequestSchema, privacyRequestIdSchema, privacyRequestPageSchema, privacyRequestSchema } from '@wrongform/builder-core'
import { newId, WfError } from '@wrongform/kernel'
import type { SecretStore, WrongformKernel } from '@wrongform/kernel'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'
import { idempotencyKey, replayCreation } from '../tenancy/creation-requests.js'
import { page, pagination, paging } from '../tenancy/pagination.js'
import { tenantManagement } from '../tenancy/tenant-management.js'
import { createPrivacySubjectHash, privacyRequestAddress } from './request-address.js'

const path = '/api/v1/gdpr-requests'
const collection = 'gdpr-requests'
const headers = { 'Cache-Control': 'no-store' }
export const privacyRequestRow = v.strictObject({ ...privacyRequestSchema.shape, createdAt: v.date(), completedAt: v.date().nullable() })

export function readPrivacyRequest(value: unknown) {
  const { createdAt, completedAt, ...record } = privacyRequestRow.parse(value)
  return privacyRequestSchema.parse({ ...record, createdAt: createdAt.toISOString(), completedAt: completedAt?.toISOString() ?? null })
}

export function createPrivacyRequestRoutes(kernel: Pick<WrongformKernel, 'events' | 'requests'>, masterKey: Uint8Array,
  secrets: Pick<SecretStore, 'putWithin'>): readonly HttpRoute[] {
  const management = tenantManagement(kernel, 'gdpr:manage')
  const subjectHash = createPrivacySubjectHash(masterKey)
  return [{
    path, method: 'get', operationId: 'listPrivacyRequests', summary: 'List the organization’s personal data requests',
    authentication: 'required', parameters: paging,
    responses: { 200: { description: 'Personal data request history', schema: privacyRequestPageSchema } },
    async handler({ request }) {
      const { limit, after } = pagination(request, collection, privacyRequestIdSchema)
      const records = await management.read((tx, { tenantId }) => tx.query(`
        SELECT id, kind, status, created_at AS "createdAt", completed_at AS "completedAt"
        FROM core.gdpr_requests WHERE tenant_id = $1 AND ($2::text IS NULL OR id < $2) ORDER BY id DESC LIMIT $3
      `, [tenantId, after, limit + 1]))
      return jsonResponse(privacyRequestPageSchema.parse(page(collection, records.map(readPrivacyRequest), limit)), 200, headers)
    },
  }, jsonBodyRoute({
    path, method: 'post', operationId: 'createPrivacyRequest', summary: 'Record a personal data request',
    authentication: 'required', parameters: [{ ...idempotencyKey, required: true }], body: createPrivacyRequestSchema, maxBodyBytes: 4_096,
    responses: { 201: { description: 'Recorded personal data request', schema: privacyRequestSchema },
      409: { description: 'Idempotency key already used with different input' }, 422: { description: 'Invalid personal data request' } },
  }, async ({ request }, { kind, email }) => {
    const key = idempotencyKey.schema.parse(request.headers.get('idempotency-key'))
    const created = await management.mutate(async (tx, { tenantId, actor, now }) => {
      const hash = subjectHash(tenantId, email)
      return replayCreation(tx, { tenantId, actorId: actor.id, operation: 'gdpr.request.create' }, key, [kind, hash], privacyRequestSchema, async () => {
        const id = newId('gdr')
        await secrets.putWithin(tx, privacyRequestAddress(tenantId, id), email)
        await tx.query(`INSERT INTO core.gdpr_requests (id, tenant_id, kind, subject_email_hash, requested_by, requested_by_kind, created_at)
          VALUES ($1,$2,$3,$4,$5,$6,$7)`, [id, tenantId, kind, hash, actor.id, actor.kind, now])
        await tx.emit('gdpr.request.created', { kind }, { subject: { type: 'gdpr_request', id } })
        return { id, kind, status: 'recorded', createdAt: now.toISOString(), completedAt: null } as const
      })
    })
    return jsonResponse(created, 201, headers)
  }), {
    path: `${path}/{id}/prepare`, method: 'post', operationId: 'preparePrivacyExport',
    summary: 'Queue an organization’s private personal data archive', authentication: 'required',
    parameters: [{ in: 'path', name: 'id', required: true, schema: privacyRequestIdSchema }],
    responses: { 202: { description: 'Current archive request status', schema: privacyRequestSchema },
      404: { description: 'Privacy request not found' }, 409: { description: 'The request has failed' },
      422: { description: 'The request is not an export' } },
    async handler({ params }) {
      const id = privacyRequestIdSchema.parse(params.id)
      const result = await management.mutate(async (tx, { tenantId, actor }) => {
        const [stored] = await tx.query(`SELECT id, kind, status, created_at AS "createdAt", completed_at AS "completedAt"
          FROM core.gdpr_requests WHERE tenant_id = $1 AND id = $2 FOR UPDATE`, [tenantId, id])
        if (!stored) throw new WfError('gdpr.request.not_found', 'The personal data request was not found')
        const record = readPrivacyRequest(stored)
        if (record.kind !== 'export') throw new WfError('validation.gdpr_kind', 'The personal data request does not request an export')
        if (record.status === 'failed') throw new WfError('conflict.gdpr_failed', 'The archive request has failed')
        if (record.status !== 'recorded') return record
        await tx.query(`UPDATE core.gdpr_requests SET status = 'processing', prepared_by = $3, prepared_by_kind = $4
          WHERE tenant_id = $1 AND id = $2`, [tenantId, id, actor.id, actor.kind])
        await tx.emit('core.gdpr.export_requested', {}, { subject: { type: 'gdpr_request', id } })
        return { ...record, status: 'processing' } as const
      })
      return jsonResponse(result, 202, headers)
    },
  }]
}
