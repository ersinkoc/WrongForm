import { v } from '@oxog/vld'
import { createPrivacyRequestSchema, privacyRequestIdSchema, privacyRequestPageSchema, privacyRequestSchema } from '@wrongform/builder-core'
import { newId, WfError } from '@wrongform/kernel'
import type { InstallationKeySource, OutboxTransaction, SecretStore, TenantContentRouter, WrongformKernel } from '@wrongform/kernel'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'
import { idempotencyKey, replayCreation } from '../tenancy/creation-requests.js'
import { page, pagination, paging } from '../tenancy/pagination.js'
import type { ManagementScope } from '../tenancy/tenant-management.js'
import { tenantManagement } from '../tenancy/tenant-management.js'
import { readPrivacySubject } from './matching.js'
import { createPrivacySubjectHash, privacyRequestAddress } from './request-address.js'

const path = '/api/v1/gdpr-requests'
const collection = 'gdpr-requests'
const headers = { 'Cache-Control': 'no-store' }
export const privacyRequestRow = v.strictObject({ ...privacyRequestSchema.shape, createdAt: v.date(), completedAt: v.date().nullable() })

export function readPrivacyRequest(value: unknown) {
  const { createdAt, completedAt, ...record } = privacyRequestRow.parse(value)
  return privacyRequestSchema.parse({ ...record, createdAt: createdAt.toISOString(), completedAt: completedAt?.toISOString() ?? null })
}

export function createPrivacyRequestRoutes(kernel: Pick<WrongformKernel, 'events' | 'requests'>, masterKey: InstallationKeySource,
  secrets: Pick<SecretStore, 'putWithin' | 'getWithin'>, content?: Pick<TenantContentRouter, 'read' | 'write'>): readonly HttpRoute[] {
  const primary = tenantManagement(kernel, 'gdpr:manage')
  const management = tenantManagement(kernel, 'gdpr:manage', undefined, content)
  const subjectHash = createPrivacySubjectHash(masterKey)
  async function recordRequest(tx: OutboxTransaction, scope: ManagementScope,
    record: v.infer<typeof privacyRequestSchema>, hash: string) {
    const { tenantId, actor } = scope
    const { id, kind, createdAt } = record
    const [inserted] = await tx.query(`INSERT INTO core.gdpr_requests (id, tenant_id, kind, subject_email_hash, requested_by, requested_by_kind, created_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (id) DO NOTHING RETURNING id`,
    [id, tenantId, kind, hash, actor.id, actor.kind, new Date(createdAt)])
    if (inserted) await tx.emit('gdpr.request.created', { kind }, { subject: { type: 'gdpr_request', id } })
  }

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
    const { record, dedicated, hash } = await primary.mutate(async (tx, scope) => {
      const { tenantId, actor, now } = scope
      const [tenant] = await tx.query('SELECT db_target FROM core.tenants WHERE id = $1', [tenantId])
      const dedicated = tenant?.db_target !== 'shared'
      if (dedicated && !content) throw new WfError('db.tenant_target_unavailable', 'The organization’s database is temporarily unavailable')
      const hash = subjectHash(tenantId, email)
      const record = await replayCreation(tx, { tenantId, actorId: actor.id, operation: 'gdpr.request.create' }, key,
        [kind, hash], privacyRequestSchema, async () => {
          const created = { id: newId('gdr'), kind, status: 'recorded', createdAt: now.toISOString(), completedAt: null } as const
          await secrets.putWithin(tx, privacyRequestAddress(tenantId, created.id), email)
          return created
        })
      if (!dedicated) await recordRequest(tx, scope, record, hash)
      return { record, dedicated, hash }
    })
    if (dedicated) await management.mutate(async (tx, scope, _, authority) => {
      if (tx === authority) throw new WfError('db.tenant_target_unavailable', 'The organization’s database assignment changed')
      const [existing] = await tx.query(`SELECT id FROM core.gdpr_requests
        WHERE tenant_id = $1 AND id = $2 AND subject_email_hash = $3 AND kind = $4`, [scope.tenantId, record.id, hash, record.kind])
      if (existing) return
      const storedAddress = await secrets.getWithin(authority, privacyRequestAddress(scope.tenantId, record.id))
      if (storedAddress !== email) throw new WfError('gdpr.subject_unavailable', 'The subject of the personal data request is unavailable')
      await recordRequest(tx, scope, record, hash)
    })
    return jsonResponse(record, 201, headers)
  }), {
    path: `${path}/{id}/prepare`, method: 'post', operationId: 'preparePrivacyExport',
    summary: 'Queue an organization’s private personal data archive', authentication: 'required',
    parameters: [{ in: 'path', name: 'id', required: true, schema: privacyRequestIdSchema }],
    responses: { 202: { description: 'Current archive request status', schema: privacyRequestSchema },
      404: { description: 'Privacy request not found' }, 409: { description: 'The request has failed' },
      422: { description: 'The request is not an export' } },
    async handler({ params }) {
      const id = privacyRequestIdSchema.parse(params.id)
      const result = await management.mutate(async (tx, { tenantId, actor }, _, authority) => {
        const [stored] = await tx.query(`SELECT id, kind, status, created_at AS "createdAt", completed_at AS "completedAt"
          FROM core.gdpr_requests WHERE tenant_id = $1 AND id = $2 FOR UPDATE`, [tenantId, id])
        if (!stored) throw new WfError('gdpr.request.not_found', 'The personal data request was not found')
        const record = readPrivacyRequest(stored)
        if (record.kind !== 'export') throw new WfError('validation.gdpr_kind', 'The personal data request does not request an export')
        if (record.status === 'failed') throw new WfError('conflict.gdpr_failed', 'The archive request has failed')
        if (record.status !== 'recorded') return record
        if (tx !== authority) await readPrivacySubject(tx, secrets, subjectHash, tenantId, id, ['recorded'], authority)
        await tx.query(`UPDATE core.gdpr_requests SET status = 'processing', prepared_by = $3, prepared_by_kind = $4
          WHERE tenant_id = $1 AND id = $2`, [tenantId, id, actor.id, actor.kind])
        await tx.emit('core.gdpr.export_requested', {}, { subject: { type: 'gdpr_request', id } })
        return { ...record, status: 'processing' } as const
      })
      return jsonResponse(result, 202, headers)
    },
  }]
}
