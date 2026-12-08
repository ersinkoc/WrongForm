import { v } from '@oxog/vld'
import { claimScimCredential, WfError } from '@wrongform/kernel'
import type { DatabasePools, SqlExecutor, WrongformKernel } from '@wrongform/kernel'
import { readJsonPayload } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'
import { activeScimProvider, scimBasePath, scimCredentialFromRequest, scimJson, scimProblem } from './scim-http.js'
import { addScimUser, changeScimUser, listScimUsers, readScimUser, scimUserId } from './scim-users.js'

type UserProtocol = NonNullable<NonNullable<ReturnType<typeof activeScimProvider>>['users']>
type Credential = NonNullable<Awaited<ReturnType<typeof claimScimCredential>>>
type Change = NonNullable<Parameters<typeof changeScimUser>[3]>
type Read = 'list' | 'detail'
type Write = 'create' | 'replace' | 'patch' | 'close'

const userPath = `${scimBasePath}/Users` as const
const unavailable = () => scimProblem(404, 'The directory user was not found')

async function boundedBody(request: Request) {
  try {
    return { ok: true, value: await readJsonPayload(request, 128 * 1_024) } as const
  } catch (error) {
    if (!(error instanceof WfError)) throw error
    if (error.code === 'http.body_too_large') return { ok: false, response: scimProblem(413, 'The SCIM request body is too large') } as const
    if (error.code === 'http.unsupported_media_type') return { ok: false, response: scimProblem(415, 'Expected a JSON SCIM request') } as const
    return { ok: false, response: scimProblem(400, 'The SCIM JSON request is malformed', 'invalidSyntax') } as const
  }
}

function scimOperationError(error: unknown) {
  if (!(error instanceof WfError)) throw error
  switch (error.code) {
    case 'auth.forbidden':
    case 'tenant.suspended':
      return scimProblem(403, 'The organization cannot provision this account')
    case 'quota.members':
      return scimProblem(403, 'The organization has no member seat available')
    case 'conflict.last_owner':
      return scimProblem(409, 'The last active organization owner must remain assigned')
    case 'conflict.scim_user_name':
    case 'conflict.scim_membership':
    case 'conflict.scim_external_id':
      return scimProblem(409, 'A directory record already uses this identity', 'uniqueness')
    case 'conflict.scim_role':
      return scimProblem(409, 'The organization viewer role is unavailable')
    case 'tenant.not_found':
      return scimProblem(403, 'The directory organization is unavailable')
    default:
      throw error
  }
}

async function writeUser(tx: SqlExecutor, credential: Credential, protocol: UserProtocol, base: string,
  operation: Write, id: string | null, body: unknown) {
  const scope = { tenantId: credential.tenantId, credentialId: credential.id }
  if (operation === 'create' || operation === 'replace') {
    const input = protocol.readUser(body)
    if (!input.ok) return scimProblem(400, input.detail, input.type)
    if (operation === 'create') {
      const record = await addScimUser(tx, scope, input.value)
      if (!record) throw new WfError('db.invalid_scim_user', 'The created directory user is unavailable')
      return scimJson(protocol.writeUser(record, base), 201, base + '/Users/' + encodeURIComponent(record.id))
    }
    const current = id && await readScimUser(tx, credential.tenantId, id)
    if (!id || !current) return unavailable()
    if (current.userName !== input.value.userName) return scimProblem(400, 'The directory user name is immutable', 'mutability')
    const result = await changeScimUser(tx, scope, id, {
      active: input.value.active, displayName: input.value.displayName ?? null, externalId: input.value.externalId ?? null,
    })
    return result?.resource ? scimJson(protocol.writeUser(result.resource, base)) : unavailable()
  }
  if (!id) return unavailable()
  if (operation === 'close') {
    const result = await changeScimUser(tx, scope, id, {}, true)
    return result ? new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } }) : unavailable()
  }
  const input = protocol.readPatch(body)
  if (!input.ok) return scimProblem(400, input.detail, input.type)
  let patch: Change = {}
  for (const change of input.value) patch = { ...patch, [change.field]: change.value }
  const result = await changeScimUser(tx, scope, id, patch)
  return result?.resource ? scimJson(protocol.writeUser(result.resource, base)) : unavailable()
}

export function createScimUserRoutes({ publicUrl, database, kernel }: {
  readonly publicUrl: string
  readonly database: Pick<DatabasePools, 'withTenant' | 'withPlatform'>
  readonly kernel: Pick<WrongformKernel, 'plugins' | 'registries'>
}): readonly HttpRoute[] {
  const base = new URL(scimBasePath, publicUrl).href
  function userRoute(method: HttpRoute['method'], operation: Read | Write): HttpRoute {
    const single = operation !== 'list' && operation !== 'create'
    const read = operation === 'list' || operation === 'detail'
    const bodyRequired = !read && operation !== 'close'
    return {
      path: single ? `${userPath}/{id}` : userPath, method, operationId: operation + 'ScimUser',
      summary: operation + ' SCIM user',
      ...(single && { parameters: [{ name: 'id', in: 'path', required: true, schema: v.string() }] }),
      ...(bodyRequired && { requestBody: v.unknown() }),
      responses: { [operation === 'create' ? 201 : operation === 'close' ? 204 : 200]: { description: 'SCIM user operation' } },
      async handler(event) {
        const credentials = await scimCredentialFromRequest(event, 'scim-directory-ip')
        if (credentials instanceof Response) return credentials
        const body = bodyRequired ? await boundedBody(event.request) : undefined
        const id = single ? scimUserId.safeParse(event.params.id).data ?? null : null
        const execute = async (tx: SqlExecutor) => {
          const credential = await claimScimCredential(tx, credentials.token, read ? 'read' : 'write')
          if (!credential) return scimProblem(401, 'A valid directory credential is required')
          const protocol = activeScimProvider(kernel)?.users
          if (!protocol || (single && !id)) return unavailable()
          if (body && !body.ok) return body.response
          if (operation === 'list') {
            const input = protocol.readList(new URL(event.request.url).searchParams)
            if (!input.ok) return scimProblem(400, input.detail, input.type)
            return scimJson(protocol.writeList(await listScimUsers(tx, credential.tenantId, input.value), base))
          }
          if (operation === 'detail') {
            const record = id && await readScimUser(tx, credential.tenantId, id)
            return record ? scimJson(protocol.writeUser(record, base)) : unavailable()
          }
          return writeUser(tx, credential, protocol, base, operation, id, body?.value)
        }
        try {
          return await (read ? database.withTenant(credentials.tenantId, execute) : database.withPlatform('identity', execute))
        } catch (error) {
          return scimOperationError(error)
        }
      },
    }
  }
  return [userRoute('get', 'list'), userRoute('get', 'detail'), userRoute('post', 'create'),
    userRoute('put', 'replace'), userRoute('patch', 'patch'), userRoute('delete', 'close')]
}
