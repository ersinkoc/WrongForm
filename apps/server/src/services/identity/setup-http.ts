import { createHash, timingSafeEqual } from 'node:crypto'
import { v } from '@oxog/vld'
import { createFirstPlatformAdminInDatabase, firstPlatformAdminSetupSchema, hasPlatformAdmin, opaqueTokenSchema, WfError } from '@wrongform/kernel'
import type { DatabasePools } from '@wrongform/kernel'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'

const path = '/api/v1/setup'
const statusSchema = v.strictObject({ required: v.boolean(), publicUrl: v.string().exactOptional() })
const noStore = { 'Cache-Control': 'no-store' }

export function createSetupRoutes(database: DatabasePools, setupKeyDigest: Uint8Array, publicUrl: string): readonly HttpRoute[] {
  const publicOrigin = new URL(publicUrl).origin
  const status: HttpRoute = {
    method: 'get', path, operationId: 'setupStatus', summary: 'Check if the first administrator is required',
    parameters: [{ in: 'query', name: 'defaults', required: false, schema: v.literal('1') }],
    responses: { 200: { description: 'Installation setup status', schema: statusSchema } },
    async handler({ request }) {
      const required = !await database.withPlatform('identity', hasPlatformAdmin)
      const includeDefaults = new URL(request.url).searchParams.get('defaults') === '1'
      return jsonResponse({ required, ...(required && includeDefaults && { publicUrl: publicOrigin }) }, 200, noStore)
    },
  }
  const create = jsonBodyRoute({
    method: 'post', path, operationId: 'createFirstAdministrator', summary: 'Create the first platform administrator',
    body: firstPlatformAdminSetupSchema, maxBodyBytes: 16_384,
    responses: {
      204: { description: 'Administrator created' }, 403: { description: 'Invalid installation key or origin' },
      409: { description: 'An administrator already exists or the email is in use' },
      413: { description: 'Request body too large' },
    },
  }, async (_event, input) => {
    await createFirstPlatformAdminInDatabase(database, input)
    return new Response(null, { status: 204, headers: noStore })
  })
  return [status, { ...create, handler(event) {
    const { request } = event
    const origin = request.headers.get('origin')
    const key = opaqueTokenSchema.safeParse(request.headers.get('x-wf-setup-key'))
    if ((origin !== null && origin !== publicOrigin && origin !== new URL(request.url).origin)
      || !key.success || !timingSafeEqual(setupKeyDigest, createHash('sha256').update(key.data).digest())) {
      throw new WfError('auth.invalid_setup_key', 'Invalid installation key or origin')
    }
    return create.handler(event)
  } }]
}
