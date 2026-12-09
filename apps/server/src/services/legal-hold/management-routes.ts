import { v } from '@oxog/vld'
import { appendAudit, newId, WfError } from '@wrongform/kernel'
import type { OutboxTransaction, SqlExecutor, SqlRow, TenantContentRouter } from '@wrongform/kernel'
import { createLegalHold, legalHoldDetail, legalHoldId, legalHoldPage, legalHoldStatus, legalHoldSummary } from '../../api/schemas/legal-holds.js'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'
import { idempotencyKey, replayCreation } from '../tenancy/creation-requests.js'
import { page, pagination, paging } from '../tenancy/pagination.js'
import { checkRevision, etagHeader, ifMatch, recordTag } from '../tenancy/record-revision.js'
import { tenantManagement } from '../tenancy/tenant-management.js'
import type { ManagementScope, TenantManagementKernel } from '../tenancy/tenant-management.js'

const collection = 'tenant-legal-holds'
const path = '/api/v1/tenant/legal-holds'
const detailPath = `${path}/{id}`
const holdParam = { name: 'id', in: 'path', required: true, schema: legalHoldId } as const
const summaryResponse = { description: 'Organization legal hold metadata', schema: legalHoldSummary, headers: etagHeader }
const noStore = { 'Cache-Control': 'no-store' }
const columns = 'id, subject_type AS "subjectType", subject_id AS "subjectId", created_by AS "createdBy", created_at AS "createdAt", released_by AS "releasedBy", released_at AS "releasedAt"'

type Hold = v.infer<typeof legalHoldSummary>

function summary({ createdAt, releasedAt, ...fields }: SqlRow): Hold {
  return legalHoldSummary.parse({ ...fields, createdAt: v.date().parse(createdAt).toISOString(),
    releasedAt: v.date().nullable().parse(releasedAt)?.toISOString() ?? null })
}

function holdHeaders({ id, releasedAt, releasedBy }: Hold) {
  return { ...noStore, ETag: recordTag(['legal-hold', id, releasedAt, releasedBy]) }
}

async function currentHold(tx: SqlExecutor, tenantId: string, id: string) {
  const [stored] = await tx.query(`SELECT ${columns}, reason FROM core.legal_holds WHERE tenant_id = $1 AND id = $2`, [tenantId, id])
  if (!stored) throw new WfError('legal_hold.not_found', 'The organization legal hold was not found')
  const { reason, ...fields } = stored
  return { hold: summary(fields), reason }
}

async function auditHold(tx: OutboxTransaction, authority: SqlExecutor, { tenantId, actor }: ManagementScope,
  action: 'legal_hold.created' | 'legal_hold.released', id: string, data: Pick<Hold, 'subjectId' | 'subjectType'>) {
  const subject = { type: 'legal_hold', id }
  const event = tx === authority ? undefined : await tx.emit(action, data, { subject })
  await appendAudit(authority, { tenantId, actor: { type: actor.kind, id: actor.id }, action, subject, data,
    ...(event && { occurredAt: event.occurredAt, sourceEventId: event.id }) })
}

export function createLegalHoldManagementRoutes(kernel: TenantManagementKernel,
  content?: Pick<TenantContentRouter, 'read' | 'write'>): readonly HttpRoute[] {
  const { read, mutate } = tenantManagement(kernel, 'gdpr:manage', 'session', content)
  return [{
    path, method: 'get', operationId: 'listTenantLegalHolds', summary: 'List organization legal holds',
    authentication: 'required', parameters: [...paging, { name: 'status', in: 'query', required: false, schema: legalHoldStatus }],
    responses: { 200: { description: 'Legal hold metadata page', schema: legalHoldPage } },
    async handler({ request }) {
      const status = legalHoldStatus.parse(new URL(request.url).searchParams.get('status') ?? 'active')
      const filter = collection + '-' + status
      const { limit, after } = pagination(request, filter, legalHoldId)
      const rows = await read((tx, { tenantId }) => tx.query(`
        SELECT ${columns} FROM core.legal_holds WHERE tenant_id = $1
          AND ($2 = 'all' OR (($2 = 'active') = (released_at IS NULL)))
          AND ($3::text IS NULL OR id > $3) ORDER BY id LIMIT $4
      `, [tenantId, status, after, limit + 1]))
      return jsonResponse(page(filter, rows.map(summary), limit), 200, noStore)
    },
  }, jsonBodyRoute({
    path, method: 'post', operationId: 'createTenantLegalHold', summary: 'Open a legal hold',
    authentication: 'required', parameters: [idempotencyKey], body: createLegalHold, maxBodyBytes: 26 * 1_024,
    responses: { 201: summaryResponse },
  }, async ({ request }, { subjectType, subjectId, reason }) => {
    const body = await mutate((tx, scope, _, authority) => replayCreation(
      tx, { tenantId: scope.tenantId, actorId: scope.actor.id, operation: 'legal_hold.create' }, request.headers.get('idempotency-key'),
      [subjectType, subjectId, reason], legalHoldSummary, async () => {
        const { tenantId, actor } = scope
        const id = newId('lhd')
        let created: SqlRow | undefined
        try {
          if (subjectType === 'submission') {
            // A response hold also prevents its form from being archived.
            await tx.query(`SELECT f.id FROM core.forms f JOIN core.submissions s
              ON s.tenant_id = f.tenant_id AND s.form_id = f.id WHERE s.tenant_id = $1 AND s.id = $2 FOR KEY SHARE OF f`, [tenantId, subjectId])
          }
          [created] = await tx.query(`
            INSERT INTO core.legal_holds (id,tenant_id,subject_type,subject_id,created_by,reason) VALUES ($1,$2,$3,$4,$5,$6)
            ON CONFLICT (tenant_id, subject_type, subject_id) WHERE released_at IS NULL DO NOTHING RETURNING ${columns}
          `, [id, tenantId, subjectType, subjectId, actor.id, reason])
        } catch (error) {
          if (error instanceof Error && 'code' in error && error.code === '23503') {
            throw new WfError('legal_hold_target.not_found', 'The organization legal hold subject was not found')
          }
          throw error
        }
        if (!created) throw new WfError('conflict.legal_hold_active', 'An active hold already covers this subject')
        await auditHold(tx, authority, scope, 'legal_hold.created', id, { subjectType, subjectId })
        return summary(created)
      },
    ))
    return jsonResponse(body, 201, { ...holdHeaders(body), Location: path + '/' + body.id })
  }), {
    path: detailPath, method: 'get', operationId: 'readTenantLegalHold', summary: 'Read an organization legal hold',
    authentication: 'required', parameters: [holdParam],
    responses: { 200: { description: 'Organization legal hold details', schema: legalHoldDetail, headers: etagHeader } },
    async handler({ params }) {
      const id = legalHoldId.parse(params.id)
      const { hold, reason } = await read((tx, { tenantId }) => currentHold(tx, tenantId, id))
      return jsonResponse(legalHoldDetail.parse({ ...hold, reason }), 200, holdHeaders(hold))
    },
  }, {
    path: `${detailPath}/release`, method: 'post', operationId: 'releaseTenantLegalHold', summary: 'Release a legal hold',
    authentication: 'required', parameters: [holdParam, ifMatch], responses: { 200: summaryResponse },
    async handler({ request, params }) {
      const id = legalHoldId.parse(params.id)
      const saved = await mutate(async (tx, scope, _, authority) => {
        const { tenantId, actor } = scope
        const { hold } = await currentHold(tx, tenantId, id)
        checkRevision(request, holdHeaders(hold).ETag)
        if (hold.releasedAt !== null) return hold
        const [released] = await tx.query(`
          UPDATE core.legal_holds SET released_at = clock_timestamp(), released_by = $3
          WHERE tenant_id = $1 AND id = $2 AND released_at IS NULL RETURNING ${columns}
        `, [tenantId, id, actor.id])
        if (!released) throw new WfError('conflict.stale', 'The organization legal hold changed')
        await auditHold(tx, authority, scope, 'legal_hold.released', id, { subjectType: hold.subjectType, subjectId: hold.subjectId })
        return summary(released)
      })
      return jsonResponse(saved, 200, holdHeaders(saved))
    },
  }]
}
