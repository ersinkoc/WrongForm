import { v } from '@oxog/vld'
import { appendAudit, federatedRoleMappingSchema, newId, WfError } from '@wrongform/kernel'
import type { FederatedRoleMapping, SecretStore, SqlExecutor } from '@wrongform/kernel'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'
import { canonicalJsonHash } from '../canonical-json.js'
import { page, pagination, paging } from '../tenancy/pagination.js'
import { checkRevision, etagHeader, ifMatch, recordTag, revisionColumn } from '../tenancy/record-revision.js'
import { checkDelegation, tenantManagement } from '../tenancy/tenant-management.js'
import type { TenantManagementKernel } from '../tenancy/tenant-management.js'

const collection = '/api/v1/tenant/oidc-providers'
const item = `${collection}/{id}` as const
const noStore = { 'Cache-Control': 'no-store' }
const id = v.string().regex(/^oid_[0-9A-HJKMNP-TV-Z]{26}$/u)
function isSecureConfigurationUrl(value: string) {
  const parsed = URL.parse(value)
  return parsed?.protocol === 'https:' && !parsed.username && !parsed.password && !parsed.search && !parsed.hash
}
const httpsUrl = v.string().max(2048).refine(isSecureConfigurationUrl, 'Expected a secure OpenID Connect URL.')
const issuer = httpsUrl
const trustedOrigin = httpsUrl.refine(value => new URL(value).pathname === '/', 'Expected a secure origin.')
const scopes = v.array(v.string().min(1).max(128).regex(/^[!-~]+$/u)).max(32)
  .refine(values => values.every(value => !value.includes('"') && !value.includes('\\')) && new Set(values).size === values.length, 'Choose distinct OpenID Connect scopes.')
const shape = {
  name: v.string().trim().min(1).max(120), issuer, clientId: v.string().min(1).max(512),
  scopes, trustedOrigins: v.array(trustedOrigin).max(16), claimMapping: federatedRoleMappingSchema,
}
const secret = v.string().min(1).max(8192)
const createProvider = v.strictObject({ ...shape, clientSecret: secret })
const updateProvider = createProvider.extend({ enabled: v.boolean() }).partial()
  .refine(value => Object.keys(value).length > 0, 'Choose at least one provider setting to update.')
const provider = v.strictObject({
  id, ...shape, enabled: v.boolean(), createdAt: v.iso.datetime(), updatedAt: v.iso.datetime(),
})
const stored = provider.extend({ createdAt: v.date(), updatedAt: v.date(), revision: v.string().regex(/^[1-9][0-9]{0,18}$/u) })
const columns = `id, name, issuer, client_id AS "clientId", scopes, trusted_origins AS "trustedOrigins",
  claim_mapping AS "claimMapping", enabled, created_at AS "createdAt", updated_at AS "updatedAt", ${revisionColumn}`
const providerId = { in: 'path', name: 'id', required: true, schema: id } as const
const providerResponse = { description: 'OIDC provider settings', schema: provider, headers: etagHeader }
const optionsSchema = v.strictObject({ publicOrigin: v.string(), roles: v.array(v.strictObject({ key: v.string(), name: v.string() })) })
const roleOption = v.strictObject({ key: v.string(), name: v.string(), permissions: v.array(v.string()) })

function readProvider(raw: unknown) {
  if (!raw) throw new WfError('oidc_provider.not_found', 'The OIDC provider was not found')
  const { revision, createdAt, updatedAt, ...rest } = stored.parse(raw)
  const body = { ...rest, createdAt: createdAt.toISOString(), updatedAt: updatedAt.toISOString() }
  return { body, etag: recordTag(['oidc-provider', body.id, revision]) }
}

async function validateMapping(tx: SqlExecutor, tenantId: string, allowed: ReadonlySet<string>, mapping: FederatedRoleMapping) {
  const roles = [...new Set([...mapping.rules.map(rule => rule.roleKey), ...(mapping.defaultRoleKey ? [mapping.defaultRoleKey] : [])])]
  const grants = mapping.rules.flatMap(rule => rule.workspaceGrants ?? [])
  const workspaces = [...new Set(grants.map(grant => grant.workspaceId))]
  const localRoles = await tx.query('SELECT permissions FROM core.roles WHERE tenant_id = $1 AND key = ANY($2::text[]) AND archived_at IS NULL',
    [tenantId, roles])
  const localWorkspaces = await tx.query('SELECT id FROM core.workspaces WHERE tenant_id = $1 AND id = ANY($2::text[]) AND archived_at IS NULL',
    [tenantId, workspaces])
  if (localRoles.length !== roles.length || localWorkspaces.length !== workspaces.length) {
    throw new WfError('validation.oidc_mapping', 'Choose active roles and workspaces in this organization')
  }
  checkDelegation(allowed, [...localRoles.flatMap(role => v.array(v.string()).parse(role.permissions)),
    ...grants.flatMap(grant => grant.permissions)])
}

async function validateUnique(tx: SqlExecutor, tenantId: string, normalizedIssuer: string, clientId: string, existingId: string | null = null) {
  const [duplicate] = await tx.query(`
    SELECT id FROM core.oidc_providers WHERE tenant_id = $1 AND issuer = $2 AND client_id = $3 AND ($4::text IS NULL OR id <> $4)
  `, [tenantId, normalizedIssuer, clientId, existingId])
  if (duplicate) throw new WfError('conflict.oidc_provider_exists', 'The issuer and client are already registered')
}

function normalizeOrigins(origins: readonly string[]): string[] {
  return [...new Set(origins.map(origin => new URL(origin).origin))]
}

export function createOidcProviderSettingsRoutes(kernel: TenantManagementKernel, secrets: Pick<SecretStore, 'putWithin'>,
  publicUrl: string): readonly HttpRoute[] {
  const publicOrigin = new URL(publicUrl).origin
  const { read, mutate } = tenantManagement(kernel, 'tenant:manage', 'session')
  return [{
    path: '/api/v1/tenant/oidc-provider-options', method: 'get', operationId: 'getOidcProviderOptions', summary: 'Read available OIDC configuration options',
    authentication: 'required', responses: { 200: { description: 'Installation origin and assignable tenant roles', schema: optionsSchema } },
    async handler() {
      const roles = await read(async (tx, { tenantId }, allowed) => (await tx.query(`
        SELECT key, name, permissions FROM core.roles WHERE tenant_id = $1 AND archived_at IS NULL ORDER BY name, key
      `, [tenantId])).map(row => roleOption.parse(row)).filter(role => role.permissions.every(permission => allowed.has(permission)))
        .map(({ key, name }) => ({ key, name })))
      return jsonResponse({ publicOrigin, roles }, 200, noStore)
    },
  }, {
    path: collection, method: 'get', operationId: 'listOidcProviders', summary: 'List the organization’s OIDC providers',
    authentication: 'required', parameters: paging,
    responses: { 200: { description: 'OIDC providers', schema: v.strictObject({ items: v.array(provider), nextCursor: v.string().nullable() }) } },
    async handler({ request }) {
      const { limit, after } = pagination(request, 'oidc-providers', id)
      const result = await read(async (tx, scope) => page('oidc-providers', (await tx.query(`
        SELECT ${columns} FROM core.oidc_providers WHERE tenant_id = $1 AND ($2::text IS NULL OR id > $2)
        ORDER BY id LIMIT $3
      `, [scope.tenantId, after, limit + 1])).map(raw => readProvider(raw).body), limit))
      return jsonResponse(result, 200, noStore)
    },
  }, {
    path: item, method: 'get', operationId: 'getOidcProvider', summary: 'Read an OIDC provider',
    authentication: 'required', parameters: [providerId], responses: { 200: providerResponse },
    async handler({ params }) {
      const result = await read(async (tx, scope) => readProvider((await tx.query(`
        SELECT ${columns} FROM core.oidc_providers WHERE tenant_id = $1 AND id = $2
      `, [scope.tenantId, id.parse(params.id)]))[0]))
      return jsonResponse(result.body, 200, { ...noStore, ETag: result.etag })
    },
  }, jsonBodyRoute({
    path: collection, method: 'post', operationId: 'createOidcProvider', summary: 'Configure an OIDC provider',
    authentication: 'required', body: createProvider, maxBodyBytes: 64 * 1024, responses: { 201: providerResponse },
  }, async (_event, input) => {
    const result = await mutate(async (tx, scope, allowed) => {
      const { tenantId } = scope
      const providerId = newId('oid')
      const normalizedIssuer = new URL(input.issuer).href
      await validateMapping(tx, tenantId, allowed, input.claimMapping)
      await validateUnique(tx, tenantId, normalizedIssuer, input.clientId)
      const [row] = await tx.query(`
        INSERT INTO core.oidc_providers (id, tenant_id, name, issuer, client_id, scopes, trusted_origins, claim_mapping)
        VALUES ($1,$2,$3,$4,$5,$6::text[],$7::text[],$8::jsonb) RETURNING ${columns}
      `, [providerId, tenantId, input.name, normalizedIssuer, input.clientId, input.scopes, normalizeOrigins(input.trustedOrigins), input.claimMapping])
      await secrets.putWithin(tx, { tenantId, owner: 'auth-oidc', name: providerId }, input.clientSecret)
      await appendAudit(tx, {
        tenantId, actor: { type: scope.actor.kind, id: scope.actor.id }, action: 'oidc_provider.created',
        subject: { type: 'oidc_provider', id: providerId }, data: {}, occurredAt: scope.now.toISOString(),
      })
      return readProvider(row)
    })
    return jsonResponse(result.body, 201, { ...noStore, ETag: result.etag })
  }), jsonBodyRoute({
    path: item, method: 'patch', operationId: 'updateOidcProvider', summary: 'Update an OIDC provider',
    authentication: 'required', parameters: [providerId, ifMatch], body: updateProvider, maxBodyBytes: 64 * 1024,
    responses: { 200: providerResponse },
  }, async ({ request, params }, input) => {
    const providerId = id.parse(params.id)
    const result = await mutate(async (tx, scope, allowed) => {
      const { tenantId } = scope
      const [raw] = await tx.query(`
        SELECT ${columns} FROM core.oidc_providers WHERE tenant_id = $1 AND id = $2 FOR UPDATE
      `, [tenantId, providerId])
      const current = readProvider(raw)
      checkRevision(request, current.etag)
      const { clientSecret } = input
      const previous = current.body
      const next = {
        ...previous, name: input.name ?? previous.name, issuer: new URL(input.issuer ?? previous.issuer).href,
        clientId: input.clientId ?? previous.clientId, scopes: input.scopes ?? previous.scopes,
        trustedOrigins: input.trustedOrigins ? normalizeOrigins(input.trustedOrigins) : previous.trustedOrigins,
        claimMapping: input.claimMapping ?? previous.claimMapping, enabled: input.enabled ?? previous.enabled,
      }
      if (clientSecret === undefined && canonicalJsonHash(next) === canonicalJsonHash(previous)) return current
      if (input.claimMapping !== undefined || input.enabled === true) await validateMapping(tx, tenantId, allowed, next.claimMapping)
      await validateUnique(tx, tenantId, next.issuer, next.clientId, providerId)
      const [updated] = await tx.query(`
        UPDATE core.oidc_providers SET name = $3, issuer = $4, client_id = $5, scopes = $6::text[],
          trusted_origins = $7::text[], claim_mapping = $8::jsonb, enabled = $9, revision = revision + 1, updated_at = statement_timestamp()
        WHERE tenant_id = $1 AND id = $2 RETURNING ${columns}
      `, [tenantId, providerId, next.name, next.issuer, next.clientId, next.scopes, next.trustedOrigins, next.claimMapping, next.enabled])
      if (clientSecret !== undefined) await secrets.putWithin(tx, { tenantId, owner: 'auth-oidc', name: providerId }, clientSecret)
      await appendAudit(tx, {
        tenantId, actor: { type: scope.actor.kind, id: scope.actor.id }, action: 'oidc_provider.updated',
        subject: { type: 'oidc_provider', id: providerId }, data: {}, occurredAt: scope.now.toISOString(),
      })
      return readProvider(updated)
    })
    return jsonResponse(result.body, 200, { ...noStore, ETag: result.etag })
  })]
}
