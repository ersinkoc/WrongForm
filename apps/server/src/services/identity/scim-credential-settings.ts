import { v } from '@oxog/vld'
import { issueScimCredential, revokeScimCredential, scimCredentialId } from '@wrongform/kernel'
import type { SecretKeyRing } from '@wrongform/kernel'
import { issuedScimCredential, newScimCredential, scimCredential, scimCredentialsPage } from '../../api/schemas/scim-credentials.js'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'
import { idempotencyKey, replayCreation } from '../tenancy/creation-requests.js'
import { page, pagination, paging } from '../tenancy/pagination.js'
import { tenantManagement } from '../tenancy/tenant-management.js'
import type { TenantManagementKernel } from '../tenancy/tenant-management.js'

const path = '/api/v1/tenant/scim-credentials'
const noStore = { 'Cache-Control': 'no-store' }
const row = scimCredential.extend({
  createdAt: v.date(), expiresAt: v.date().nullable(), lastUsedAt: v.date().nullable(), revokedAt: v.date().nullable(),
})
const encryptedResponse = v.strictObject({
  credential: scimCredential, wrapped: v.strictObject({ keyVersion: v.number().int().positive(), ciphertext: v.string() }),
})

function metadata(input: unknown) {
  const credential = row.parse(input)
  return {
    ...credential, createdAt: credential.createdAt.toISOString(), expiresAt: credential.expiresAt?.toISOString() ?? null,
    lastUsedAt: credential.lastUsedAt?.toISOString() ?? null, revokedAt: credential.revokedAt?.toISOString() ?? null,
  }
}

function replayAddress(tenantId: string, actorId: string, id: string) {
  return { tenantId, owner: 'core-scim-credentials', name: `replay:${actorId}:${id}` }
}

export function createScimCredentialSettingsRoutes(kernel: TenantManagementKernel, keys: SecretKeyRing): readonly HttpRoute[] {
  const { read, mutate } = tenantManagement(kernel, 'tenant:manage', 'session')
  return [{
    path, method: 'get', operationId: 'listScimCredentials', summary: 'List directory credential metadata',
    authentication: 'required', parameters: paging,
    responses: { 200: { description: 'Directory credentials page', schema: scimCredentialsPage } },
    async handler({ request }) {
      const { limit, after } = pagination(request, 'scim-credentials', scimCredentialId)
      const rows = await read((tx, { tenantId }) => tx.query(`
        SELECT id, name, prefix, created_by AS "createdBy", created_at AS "createdAt", expires_at AS "expiresAt",
          last_used_at AS "lastUsedAt", revoked_at AS "revokedAt"
        FROM core.scim_credentials WHERE tenant_id = $1 AND ($2::text IS NULL OR id > $2)
        ORDER BY id LIMIT $3
      `, [tenantId, after, limit + 1]))
      return jsonResponse(page('scim-credentials', rows.map(metadata), limit), 200, noStore)
    },
  }, jsonBodyRoute({
    path, method: 'post', operationId: 'issueScimCredential', summary: 'Issue a directory provisioning credential',
    authentication: 'required', parameters: [idempotencyKey], body: newScimCredential, maxBodyBytes: 4_096,
    responses: { 201: { description: 'Issued directory credential and its token', schema: issuedScimCredential } },
  }, async ({ request }, { name, expiresAt }) => {
    const expiry = expiresAt === undefined ? null : new Date(expiresAt)
    const result = await mutate(async (tx, { tenantId, actor }) => {
      const { credential, wrapped } = await replayCreation(tx, { tenantId, actorId: actor.id, operation: 'scim.credential.create' },
        request.headers.get('idempotency-key'), [name, expiry?.toISOString() ?? null], encryptedResponse, async () => {
          const { token, ...stored } = await issueScimCredential(tx, { tenantId, actorId: actor.id, name, expiresAt: expiry })
          const credential = metadata({ ...stored, createdBy: actor.id, lastUsedAt: null, revokedAt: null })
          const { keyVersion, ciphertext } = keys.encrypt(replayAddress(tenantId, actor.id, credential.id), token)
          return { credential, wrapped: { keyVersion, ciphertext: Buffer.from(ciphertext).toString('base64url') } }
        })
      const token = keys.decrypt(replayAddress(tenantId, actor.id, credential.id), Buffer.from(wrapped.ciphertext, 'base64url'), wrapped.keyVersion)
      return { credential, token }
    })
    return jsonResponse(result, 201, noStore)
  }), {
    path: `${path}/{id}`, method: 'delete', operationId: 'revokeScimCredential', summary: 'Revoke a directory provisioning credential',
    authentication: 'required', parameters: [{ name: 'id', in: 'path', required: true, schema: scimCredentialId }],
    responses: { 204: { description: 'The credential cannot provision users' } },
    async handler({ params }) {
      const id = scimCredentialId.parse(params.id)
      await mutate((tx, { tenantId, actor }) => revokeScimCredential(tx, { tenantId, actorId: actor.id }, id))
      return new Response(null, { status: 204, headers: noStore })
    },
  }]
}
