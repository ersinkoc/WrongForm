import { v } from '@oxog/vld'
import { WfError } from '@wrongform/kernel'
import { jsonResponse } from '../http/json.js'
import type { HttpRoute } from '../http/route.js'
import { page, pagination, paging } from '../services/tenancy/pagination.js'
import { noStore } from '../services/tenancy/platform-records.js'
import { tenantManagement } from '../services/tenancy/tenant-management.js'
import type { TenantManagementKernel } from '../services/tenancy/tenant-management.js'
import { auditEntrySchema, auditFilterQuery, auditFilterSchema, auditPageSchema, auditSequence, auditVerificationSchema } from './schemas/audit.js'

const collection = 'audit'
const rowSchema = auditEntrySchema.extend({ occurredAt: v.date() })
const rowsSchema = v.array(rowSchema)

function readFilter(request: Request) {
  const [input, extra] = new URL(request.url).searchParams.getAll('filter')
  if (input === undefined) return {}
  if (extra !== undefined) throw new WfError('validation.audit_filter', 'Expected a single audit filter')
  let value: unknown
  try { value = JSON.parse(input) } catch { throw new WfError('validation.audit_filter', 'Expected a JSON audit filter') }
  const parsed = auditFilterSchema.safeParse(value)
  if (!parsed.success) throw new WfError('validation.audit_filter', 'The audit filter is invalid', { issues: parsed.error.issues })
  return parsed.data
}

export function createAuditRoute(kernel: TenantManagementKernel): HttpRoute {
  const { read } = tenantManagement(kernel, 'audit:read')

  return {
    method: 'get', path: '/api/v1/audit', operationId: 'listAuditEntries', summary: 'List tenant audit entries', authentication: 'required',
    parameters: [...paging, { name: 'filter', in: 'query', required: false, schema: auditFilterQuery }],
    responses: { 200: { description: 'Tenant audit page', schema: auditPageSchema } },
    async handler({ request }) {
      const { limit, after } = pagination(request, collection, auditSequence)
      const { actor, action, from, to, subject } = readFilter(request)
      const rows = await read((tx, { tenantId }) => tx.query(`
        SELECT id, seq::text AS seq, occurred_at AS "occurredAt", actor, action, data, source_event_id AS "sourceEventId",
          jsonb_build_object('type', subject_type, 'id', subject_id) AS subject
        FROM core.audit_log
        WHERE tenant_id = $1 AND ($2::bigint IS NULL OR seq < $2)
          AND ($3::text IS NULL OR actor->>'type' = $3) AND ($4::text IS NULL OR actor->>'id' = $4)
          AND ($5::text IS NULL OR action = $5)
          AND ($6::timestamptz IS NULL OR occurred_at >= $6) AND ($7::timestamptz IS NULL OR occurred_at < $7)
          AND ($8::text IS NULL OR subject_type = $8) AND ($9::text IS NULL OR subject_id = $9)
        ORDER BY audit_log.seq DESC LIMIT $10
      `, [tenantId, after, actor?.type ?? null, actor?.id ?? null, action ?? null, from ?? null, to ?? null, subject?.type ?? null, subject?.id ?? null, limit + 1]))
      const items = rowsSchema.parse(rows).map(entry => ({ ...entry, occurredAt: entry.occurredAt.toISOString() }))
      return jsonResponse(page(collection, items, limit, item => item.seq), 200, noStore)
    },
  }
}

export function createAuditVerificationRoute(kernel: TenantManagementKernel): HttpRoute {
  const { read } = tenantManagement(kernel, 'audit:read')
  const bounds = v.strictObject({ from: auditSequence.exactOptional(), to: auditSequence.exactOptional() })
    .refine(({ from, to }) => from === undefined || to === undefined || BigInt(from) <= BigInt(to), 'Expected an ordered sequence range.')
  return {
    method: 'get', path: '/api/v1/audit/verify', operationId: 'verifyAuditChain', summary: 'Verify the active tenant audit chain', authentication: 'required',
    parameters: [
      { in: 'query', name: 'from', required: false, schema: auditSequence },
      { in: 'query', name: 'to', required: false, schema: auditSequence },
    ],
    responses: { 200: { description: 'First inconsistent audit sequence within the range', schema: auditVerificationSchema } },
    async handler({ request }) {
      const params = new URL(request.url).searchParams
      const input = bounds.safeParse(Object.fromEntries(params))
      if (params.getAll('from').length > 1 || params.getAll('to').length > 1 || !input.success) {
        throw new WfError('validation.audit_range', 'Choose one valid, ordered sequence range')
      }
      const { from = null, to = null } = input.data
      const [row] = await read((tx, { tenantId }) => tx.query(
        'SELECT core.audit_chain_first_problem($1, $2::bigint, $3::bigint)::text AS "firstBrokenSeq"', [tenantId, from, to],
      ))
      return jsonResponse(auditVerificationSchema.parse({ ...row, from, to }), 200, noStore)
    },
  }
}
