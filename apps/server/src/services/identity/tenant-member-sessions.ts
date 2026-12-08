import { v } from '@oxog/vld'
import { accountSessionId, createMemberSessionAdministration, memberSessionRow, WfError } from '@wrongform/kernel'
import type { DatabasePools, WrongformKernel } from '@wrongform/kernel'
import { memberIdSchema } from '../../api/schemas/tenant-members.js'
import { jsonResponse } from '../../http/json.js'
import type { HttpParameter, HttpRoute } from '../../http/route.js'
import { page, pagination, paging } from '../tenancy/pagination.js'

const path = '/api/v1/members/{id}/sessions'
const memberId: HttpParameter = { name: 'id', in: 'path', required: true, schema: memberIdSchema }
const session = memberSessionRow.extend({ createdAt: v.iso.datetime(), expiresAt: v.iso.datetime() })
const schema = v.strictObject({ items: v.array(session), nextCursor: v.string().nullable() })
const noStore = { 'Cache-Control': 'no-store' }

export function createTenantMemberSessionRoutes({ database, kernel }: {
  readonly database: Pick<DatabasePools, 'withPlatform'>
  readonly kernel: Pick<WrongformKernel, 'requests'>
}): readonly HttpRoute[] {
  const administration = createMemberSessionAdministration(database)
  function principal(id: unknown) {
    const { tenantId, actor } = kernel.requests.require()
    if (!tenantId || actor?.kind !== 'user') throw new WfError('auth.forbidden', 'An active organization owner session is required')
    return { tenantId, ownerId: actor.id, memberId: memberIdSchema.parse(id) }
  }
  return [{
    path, method: 'get', operationId: 'listTenantMemberSessions', summary: 'List another member’s sessions in this organization',
    authentication: 'required', parameters: [memberId, ...paging], responses: { 200: { description: 'Organization session page', schema } },
    async handler({ request, params }) {
      const scope = principal(params.id)
      const collection = `tenant-member-sessions-${scope.memberId}`
      const options = pagination(request, collection, accountSessionId)
      const rows = await administration.list(scope, options)
      const items = rows.map(row => ({ ...row, createdAt: row.createdAt.toISOString(), expiresAt: row.expiresAt.toISOString() }))
      return jsonResponse(page(collection, items, options.limit), 200, noStore)
    },
  }, {
    path: `${path}/{sessionId}`, method: 'delete', operationId: 'revokeTenantMemberSession', summary: 'Close another member’s organization session',
    authentication: 'required', parameters: [memberId, { name: 'sessionId', in: 'path', required: true, schema: accountSessionId }],
    responses: { 204: { description: 'Organization session closed' } },
    async handler({ params }) {
      await administration.close(principal(params.id), accountSessionId.parse(params.sessionId))
      return new Response(null, { status: 204, headers: noStore })
    },
  }]
}
