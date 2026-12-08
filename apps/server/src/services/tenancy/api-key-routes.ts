import { v } from '@oxog/vld'
import { createApiKeyToken, newId, WfError } from '@wrongform/kernel'
import type { SecretKeyRing } from '@wrongform/kernel'
import { apiKeyIdSchema, apiKeysPageSchema, apiKeySchema, createApiKeySchema, issuedApiKeySchema } from '../../api/schemas/tenant-api-keys.js'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpParameter, HttpRoute } from '../../http/route.js'
import { idempotencyKey, replayCreation } from './creation-requests.js'
import { page, pagination, paging } from './pagination.js'
import { checkDelegation, tenantManagement } from './tenant-management.js'
import type { TenantManagementKernel } from './tenant-management.js'

const path = '/api/v1/api-keys'
const noStore = { 'Cache-Control': 'no-store' }
const keyId: HttpParameter = { name: 'id', in: 'path', required: true, schema: apiKeyIdSchema }
const keyColumns = `id, name, prefix, scopes, created_by AS "createdBy", created_at AS "createdAt",
  expires_at AS "expiresAt", last_used_at AS "lastUsedAt", revoked_at AS "revokedAt"`
const keyRow = apiKeySchema.extend({
  createdAt: v.date(), expiresAt: v.date().nullable(), lastUsedAt: v.date().nullable(), revokedAt: v.date().nullable(),
})
const encryptedResponse = v.strictObject({
  key: apiKeySchema, wrapped: v.strictObject({ keyVersion: v.number().int().positive(), ciphertext: v.string() }),
})

function readKey(row: unknown) {
  const key = keyRow.parse(row)
  return {
    ...key, createdAt: key.createdAt.toISOString(), expiresAt: key.expiresAt?.toISOString() ?? null,
    lastUsedAt: key.lastUsedAt?.toISOString() ?? null, revokedAt: key.revokedAt?.toISOString() ?? null,
  }
}

function replayAddress(tenantId: string, actorId: string, keyId: string) {
  return { tenantId, owner: 'core-api-keys', name: `replay:${actorId}:${keyId}` }
}

export function createTenantApiKeyRoutes({ kernel, secretKeys }: {
  readonly kernel: TenantManagementKernel
  readonly secretKeys: SecretKeyRing
}): readonly HttpRoute[] {
  const { read, mutate } = tenantManagement(kernel, 'apikeys:manage', 'session')
  return [{
    path, method: 'get', operationId: 'listTenantApiKeys', summary: 'List API key metadata',
    authentication: 'required', parameters: paging, responses: { 200: { description: 'API key page', schema: apiKeysPageSchema } },
    async handler({ request }) {
      const { limit, after } = pagination(request, 'api-keys', apiKeyIdSchema)
      const rows = await read((tx, { tenantId }) => tx.query(`
        SELECT ${keyColumns} FROM core.api_keys WHERE tenant_id = $1 AND ($2::text IS NULL OR id > $2)
        ORDER BY id LIMIT $3
      `, [tenantId, after, limit + 1]))
      return jsonResponse(page('api-keys', rows.map(readKey), limit), 200, noStore)
    },
  }, jsonBodyRoute({
    path, method: 'post', operationId: 'createTenantApiKey', summary: 'Issue a tenant API key',
    authentication: 'required', parameters: [idempotencyKey], body: createApiKeySchema, maxBodyBytes: 4_096,
    responses: { 201: { description: 'Issued API key', schema: issuedApiKeySchema } },
  }, async ({ request }, { name, scopes, expiresAt }) => {
    const permissions = [...scopes].sort()
    const expiry = expiresAt === undefined ? null : new Date(expiresAt).toISOString()
    const result = await mutate(async (tx, { tenantId, actor }, allowed) => {
      checkDelegation(allowed, permissions)
      const result = await replayCreation(
        tx, { actorId: actor.id, tenantId, operation: 'apikey.create' }, request.headers.get('idempotency-key'),
        [name, expiry, ...permissions], encryptedResponse, async () => {
          const id = newId('key')
          const { token, prefix, digest } = createApiKeyToken(tenantId)
          const [row] = await tx.query(`
            WITH timing AS (
              SELECT statement_timestamp() AS issued,
                statement_timestamp() + (security_policy->>'apiKeyMaxDays')::integer * interval '24 hours' AS deadline
              FROM core.tenants WHERE id = $2
            )
            INSERT INTO core.api_keys (id, tenant_id, name, prefix, token_hash, scopes, created_by, created_at, expires_at)
            SELECT $1, $2, $3, $4, $5, $6, $7, issued, COALESCE($8::timestamptz, deadline)
            FROM timing
            WHERE $8::timestamptz IS NULL OR ($8::timestamptz > issued AND (deadline IS NULL OR $8::timestamptz <= deadline))
            RETURNING ${keyColumns}
          `, [id, tenantId, name, prefix, digest, permissions, actor.id, expiry])
          if (!row) throw new WfError('validation.api_key_expiry', 'The expiration must be in the future and within the organization limit')
          const key = readKey(row)
          const { keyVersion, ciphertext } = secretKeys.encrypt(replayAddress(tenantId, actor.id, id), token)
          await tx.emit('apikey.created', { prefix }, { subject: { type: 'api_key', id } })
          return { key, wrapped: { keyVersion, ciphertext: Buffer.from(ciphertext).toString('base64url') } }
        },
      )
      const { key, wrapped } = result
      const token = secretKeys.decrypt(replayAddress(tenantId, actor.id, key.id), Buffer.from(wrapped.ciphertext, 'base64url'), wrapped.keyVersion)
      return { key, token }
    })
    return jsonResponse(result, 201, noStore)
  }), {
    path: `${path}/{id}`, method: 'delete', operationId: 'revokeTenantApiKey', summary: 'Revoke an API key',
    authentication: 'required', parameters: [keyId], responses: { 204: { description: 'API key revoked' } },
    async handler({ params }) {
      const id = apiKeyIdSchema.parse(params.id)
      await mutate(async (tx, { tenantId }) => {
        const [row] = await tx.query(`
          SELECT prefix, revoked_at FROM core.api_keys WHERE tenant_id = $1 AND id = $2 FOR UPDATE
        `, [tenantId, id])
        if (!row) throw new WfError('apikey.not_found', 'The API key was not found')
        if (row.revoked_at !== null) return
        const prefix = v.string().parse(row.prefix)
        await tx.query('UPDATE core.api_keys SET revoked_at = clock_timestamp() WHERE tenant_id = $1 AND id = $2', [tenantId, id])
        await tx.emit('apikey.revoked', { prefix }, { subject: { type: 'api_key', id } })
      })
      return new Response(null, { status: 204, headers: noStore })
    },
  }]
}
