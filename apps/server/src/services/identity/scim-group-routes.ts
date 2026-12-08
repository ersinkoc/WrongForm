import { v } from '@oxog/vld'
import { claimScimCredential, WfError } from '@wrongform/kernel'
import type { DatabasePools, SqlExecutor, WrongformKernel } from '@wrongform/kernel'
import type { HttpRoute } from '../../http/route.js'
import { addScimGroup, changeScimGroup, listScimGroups, readScimGroup, scimGroupId } from './scim-groups.js'
import { activeScimProvider, boundedScimBody, scimBasePath, scimCredentialFromRequest, scimJson, scimProblem } from './scim-http.js'

type Protocol = NonNullable<NonNullable<ReturnType<typeof activeScimProvider>>['groups']>
type Scope = Parameters<typeof changeScimGroup>[1]
type Change = Parameters<typeof changeScimGroup>[3]
type Operation = 'list' | 'detail' | 'create' | 'replace' | 'patch' | 'close'

const groupPath = `${scimBasePath}/Groups` as const
const unavailable = () => scimProblem(404, 'The directory group was not found')

function groupError(error: unknown) {
  if (!(error instanceof WfError)) throw error
  switch (error.code) {
    case 'tenant.suspended':
    case 'tenant.not_found':
      return scimProblem(403, 'The directory organization is unavailable')
    case 'validation.scim_group_member':
    case 'validation.scim_group_size':
      return scimProblem(400, error.message, 'invalidValue')
    case 'conflict.scim_group_key':
      return scimProblem(409, error.message, 'uniqueness')
    case 'conflict.scim_role':
      return scimProblem(409, 'The organization viewer role is unavailable')
    default:
      throw error
  }
}

async function writeGroup(tx: SqlExecutor, scope: Scope, protocol: Protocol, base: string,
  operation: Operation, id: string | null, body: unknown) {
  if (operation === 'create' || operation === 'replace') {
    const input = protocol.readGroup(body)
    if (!input.ok) return scimProblem(400, input.detail, input.type)
    const { displayName, externalId, members } = input.value
    if (operation === 'create') {
      const record = await addScimGroup(tx, scope, { displayName, members: [...members], ...(externalId !== undefined && { externalId }) })
      if (!record) throw new WfError('db.invalid_scim_group', 'The created directory group is unavailable')
      return scimJson(protocol.writeGroup(record, base), 201, base + '/Groups/' + encodeURIComponent(record.id))
    }
    if (!id) return unavailable()
    const result = await changeScimGroup(tx, scope, id, {
      displayName, externalId: externalId ?? null, members: [{ operation: 'replace', ids: [...members] }],
    })
    return result?.resource ? scimJson(protocol.writeGroup(result.resource, base)) : unavailable()
  }
  if (!id) return unavailable()
  if (operation === 'close') {
    const result = await changeScimGroup(tx, scope, id, {}, true)
    return result ? new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } }) : unavailable()
  }
  const input = protocol.readPatch(body)
  if (!input.ok) return scimProblem(400, input.detail, input.type)
  const members: NonNullable<Change['members']> = []
  let displayName: string | undefined
  for (const change of input.value) {
    if (change.field === 'displayName') displayName = change.value
    else members.push({ operation: change.operation, ids: [...change.ids] })
  }
  const result = await changeScimGroup(tx, scope, id, { ...(displayName !== undefined && { displayName }), members })
  return result?.resource ? scimJson(protocol.writeGroup(result.resource, base)) : unavailable()
}

export function createScimGroupRoutes({ publicUrl, database, kernel }: {
  readonly publicUrl: string
  readonly database: Pick<DatabasePools, 'withTenant' | 'withPlatform'>
  readonly kernel: Pick<WrongformKernel, 'plugins' | 'registries'>
}): readonly HttpRoute[] {
  const base = new URL(scimBasePath, publicUrl).href
  function groupRoute(method: HttpRoute['method'], operation: Operation): HttpRoute {
    const single = operation !== 'list' && operation !== 'create'
    const read = operation === 'list' || operation === 'detail'
    const bodyRequired = !read && operation !== 'close'
    return {
      path: single ? `${groupPath}/{id}` : groupPath, method, operationId: operation + 'ScimGroup',
      summary: operation + ' SCIM group',
      ...(single && { parameters: [{ name: 'id', in: 'path', required: true, schema: v.string() }] }),
      ...(bodyRequired && { requestBody: v.unknown() }),
      responses: { [operation === 'create' ? 201 : operation === 'close' ? 204 : 200]: { description: 'SCIM group operation' } },
      async handler(event) {
        const credentials = await scimCredentialFromRequest(event, 'scim-directory-ip')
        if (credentials instanceof Response) return credentials
        const body = bodyRequired ? await boundedScimBody(event.request) : undefined
        const id = single ? scimGroupId.safeParse(event.params.id).data ?? null : null
        const execute = async (tx: SqlExecutor) => {
          const credential = await claimScimCredential(tx, credentials.token, read ? 'read' : 'write')
          if (!credential) return scimProblem(401, 'A valid directory credential is required')
          const protocol = activeScimProvider(kernel)?.groups
          if (!protocol || (single && !id)) return unavailable()
          if (body && !body.ok) return body.response
          if (operation === 'list') {
            const input = protocol.readList(new URL(event.request.url).searchParams)
            if (!input.ok) return scimProblem(400, input.detail, input.type)
            return scimJson(protocol.writeList(await listScimGroups(tx, credential.tenantId, input.value), base))
          }
          if (operation === 'detail') {
            const record = id && await readScimGroup(tx, credential.tenantId, id)
            return record ? scimJson(protocol.writeGroup(record, base)) : unavailable()
          }
          return writeGroup(tx, { tenantId: credential.tenantId, credentialId: credential.id }, protocol, base, operation, id, body?.value)
        }
        try {
          return await (read ? database.withTenant(credentials.tenantId, execute) : database.withPlatform('identity', execute))
        } catch (error) {
          return groupError(error)
        }
      },
    }
  }
  return [groupRoute('get', 'list'), groupRoute('get', 'detail'), groupRoute('post', 'create'),
    groupRoute('put', 'replace'), groupRoute('patch', 'patch'), groupRoute('delete', 'close')]
}
