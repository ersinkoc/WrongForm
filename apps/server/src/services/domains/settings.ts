import { v } from '@oxog/vld'
import { createOpaqueToken, digestOpaqueToken, newId, resolveInstallationPublicUrl, WfError } from '@wrongform/kernel'
import type { OutboxTransaction, SqlExecutor, WrongformKernel } from '@wrongform/kernel'
import { domainDetailSchema, domainIdSchema, domainSchema, domainsPageSchema, registerDomainSchema, restoreDomainSchema, verifyDomainSchema } from '../../api/schemas/domains.js'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpParameter, HttpRoute } from '../../http/route.js'
import { idempotencyKey, replayCreation } from '../tenancy/creation-requests.js'
import { page, pagination, paging } from '../tenancy/pagination.js'
import { storedLimits } from '../tenancy/platform-records.js'
import { checkRevision, etagHeader, ifMatch, recordTag, revisionColumn, versioned } from '../tenancy/record-revision.js'
import { tenantManagement } from '../tenancy/tenant-management.js'
import { normalizeDomainHostname } from './hostname.js'
import { createDomainProofCheck } from './verification.js'
import type { DomainProofCheck } from './verification.js'

const path = '/api/v1/domains'
const detail = `${path}/{id}` as const
const noStore = { 'Cache-Control': 'no-store' }
const columns = `id, hostname, verified_at AS "verifiedAt", tls_status AS "tlsStatus",
  created_at AS "createdAt", updated_at AS "updatedAt", archived_at AS "archivedAt"`
const key: HttpParameter = { in: 'path', name: 'id', required: true, schema: domainIdSchema }
const archived: HttpParameter = { in: 'query', name: 'archived', required: false, schema: v.enum(['true', 'false']) }
const rowSchema = domainSchema.extend({
  verifiedAt: v.date().nullable(), createdAt: v.date(), updatedAt: v.date(), archivedAt: v.date().nullable(),
})
const capacityRow = v.strictObject({
  limits: storedLimits, used: v.string().regex(/^\d+$/u).transform(value => BigInt(value)),
})
type Domain = v.infer<typeof domainSchema>

function readDomain(value: unknown): Domain {
  const { verifiedAt, createdAt, updatedAt, archivedAt, ...record } = rowSchema.parse(value)
  return { ...record, verifiedAt: verifiedAt?.toISOString() ?? null, createdAt: createdAt.toISOString(),
    updatedAt: updatedAt.toISOString(), archivedAt: archivedAt?.toISOString() ?? null }
}

function domainSecret(tenantId: string, id: string) {
  return { tenantId, owner: 'domains', name: id }
}

async function requireDomainCapacity(tx: SqlExecutor, tenantId: string) {
  const [row] = await tx.query(`
    SELECT p.limits, (SELECT count(*)::text FROM core.tenant_domains WHERE tenant_id = $1 AND archived_at IS NULL) AS used
    FROM core.plans p JOIN core.tenants t ON t.plan_id = p.id WHERE t.id = $1
  `, [tenantId])
  if (!row) throw new WfError('tenant.not_found', 'The tenant was not found')
  const { limits, used } = capacityRow.parse(row)
  if (limits.customDomains !== null && used >= BigInt(limits.customDomains)) {
    throw new WfError('quota.custom_domains', 'The organization has reached its custom domain limit')
  }
}

async function requireAvailableInstallationHost(tx: SqlExecutor, hostname: string, base: URL) {
  const installation = await resolveInstallationPublicUrl(tx, base)
  if ([base, installation].some(url => normalizeDomainHostname(url.hostname) === hostname)) {
    throw new WfError('validation.domain_hostname', 'Choose a hostname other than the installation hostname')
  }
}

async function loadDomain(tx: SqlExecutor, tenantId: string, id: string, lock = false) {
  const [row] = await tx.query(`
    SELECT ${columns}, ${revisionColumn} FROM core.tenant_domains
    WHERE tenant_id = $1 AND id = $2 ${lock ? 'FOR UPDATE' : ''}
  `, [tenantId, id])
  return versioned('domain', row, readDomain)
}

function hostnameConflict() {
  return new WfError('conflict.domain_hostname', 'The hostname already has an active registration')
}

async function restoreDomain(tx: OutboxTransaction, tenantId: string, id: string, proofHash: string) {
  try {
    const [row] = await tx.query(`
      UPDATE core.tenant_domains SET verification_token_hash = $3, verified_at = NULL, tls_status = 'pending',
        archived_at = NULL, updated_at = clock_timestamp(), revision = revision + 1
      WHERE tenant_id = $1 AND id = $2 RETURNING ${columns}, ${revisionColumn}
    `, [tenantId, id, proofHash])
    await tx.emit('domain.restored', {}, { subject: { type: 'domain', id } })
    return versioned('domain', row, readDomain)
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === '23505'
      && 'constraint_name' in error && error.constraint_name === 'tenant_domains_active_hostname_idx') throw hostnameConflict()
    throw error
  }
}

export function createTenantDomainRoutes(
  kernel: Pick<WrongformKernel, 'requests' | 'events' | 'secrets'>, base: URL, checkProof: DomainProofCheck = createDomainProofCheck(),
): readonly HttpRoute[] {
  const { read, mutate } = tenantManagement(kernel, 'domains:manage')
  function requireSecrets() {
    if (!kernel.secrets) throw new WfError('plugin.unavailable', 'Domain verification secrets are unavailable')
    return kernel.secrets
  }

  return [{
    path, method: 'get', operationId: 'listTenantDomains', summary: 'List organization domains',
    authentication: 'required', parameters: [...paging, archived], responses: { 200: { description: 'Domain page', schema: domainsPageSchema } },
    async handler({ request }) {
      const { limit, after } = pagination(request, 'domains', domainIdSchema)
      const archivedOnly = new URL(request.url).searchParams.get('archived') === 'true'
      const rows = await read((tx, { tenantId }) => tx.query(`
        SELECT ${columns} FROM core.tenant_domains WHERE tenant_id = $1 AND ($2::text IS NULL OR id > $2)
          AND archived_at IS ${archivedOnly ? 'NOT ' : ''}NULL ORDER BY id LIMIT $3
      `, [tenantId, after, limit + 1]))
      return jsonResponse(page('domains', rows.map(readDomain), limit), 200, noStore)
    },
  }, jsonBodyRoute({
    path, method: 'post', operationId: 'registerTenantDomain', summary: 'Register a hostname for ownership verification',
    authentication: 'required', parameters: [idempotencyKey], body: registerDomainSchema, maxBodyBytes: 4096,
    responses: { 201: { description: 'Registered domain', schema: domainSchema, headers: etagHeader } },
  }, async ({ request }, input) => {
    const hostname = normalizeDomainHostname(input.hostname)
    if (!hostname) throw new WfError('validation.domain_hostname', 'Enter a DNS hostname without a port, path, or scheme')
    const result = await mutate((tx, { tenantId, actor }) => replayCreation(tx, { tenantId, actorId: actor.id, operation: 'domain.create' },
      request.headers.get('idempotency-key'), [hostname], domainSchema, async () => {
        await requireAvailableInstallationHost(tx, hostname, base)
        await requireDomainCapacity(tx, tenantId)
        const id = newId('dom')
        const proof = createOpaqueToken()
        const [row] = await tx.query(`
          INSERT INTO core.tenant_domains (id, tenant_id, hostname, verification_token_hash)
          VALUES ($1, $2, $3, $4) ON CONFLICT (hostname) WHERE archived_at IS NULL DO NOTHING RETURNING ${columns}
        `, [id, tenantId, hostname, digestOpaqueToken(proof)])
        if (!row) throw hostnameConflict()
        await requireSecrets().putWithin(tx, domainSecret(tenantId, id), proof)
        await tx.emit('domain.created', {}, { subject: { type: 'domain', id } })
        return readDomain(row)
      }))
    return jsonResponse(result, 201, { ...noStore, ETag: recordTag(['domain', result.id, '1']) })
  }), {
    path: detail, method: 'get', operationId: 'getTenantDomain', summary: 'Read an organization domain and its verification proof',
    authentication: 'required', parameters: [key], responses: { 200: { description: 'Domain verification details', schema: domainDetailSchema, headers: etagHeader } },
    async handler({ params }) {
      const id = domainIdSchema.parse(params.id)
      return read(async (tx, { tenantId }) => {
        const current = await loadDomain(tx, tenantId, id)
        const proof = current.body.archivedAt === null
          ? await requireSecrets().getWithin(tx, domainSecret(tenantId, id))
          : null
        return jsonResponse({ ...current.body, proof }, 200, { ...noStore, ETag: current.etag })
      })
    },
  }, jsonBodyRoute({
    path: detail, method: 'patch', operationId: 'restoreTenantDomain', summary: 'Restore an archived organization domain',
    authentication: 'required', parameters: [key, ifMatch], body: restoreDomainSchema, maxBodyBytes: 1024,
    responses: { 200: { description: 'Restored domain', schema: domainSchema, headers: etagHeader } },
  }, async ({ request, params }) => {
    const id = domainIdSchema.parse(params.id)
    const result = await mutate(async (tx, { tenantId }) => {
      const current = await loadDomain(tx, tenantId, id, true)
      checkRevision(request, current.etag)
      if (current.body.archivedAt === null) return current
      await requireAvailableInstallationHost(tx, current.body.hostname, base)
      await requireDomainCapacity(tx, tenantId)
      const proof = createOpaqueToken()
      const restored = await restoreDomain(tx, tenantId, id, digestOpaqueToken(proof))
      await requireSecrets().putWithin(tx, domainSecret(tenantId, id), proof)
      return restored
    })
    return jsonResponse(result.body, 200, { ...noStore, ETag: result.etag })
  }), jsonBodyRoute({
    path: `${detail}/verify`, method: 'post', operationId: 'verifyTenantDomain', summary: 'Verify the current proof of domain ownership',
    authentication: 'required', parameters: [key, ifMatch], body: verifyDomainSchema, maxBodyBytes: 1024,
    responses: { 200: { description: 'Verified domain', schema: domainSchema, headers: etagHeader } },
  }, async ({ request, params, consumeRateLimit }, { method }) => {
    const id = domainIdSchema.parse(params.id)
    const snapshot = await read(async (tx, { tenantId }) => {
      const current = await loadDomain(tx, tenantId, id)
      checkRevision(request, current.etag)
      if (current.body.archivedAt !== null) throw new WfError('conflict.domain_archived', 'Restore the domain before verifying it')
      if (current.body.verifiedAt !== null) return { current, proof: null, tenantId }
      const [row] = await tx.query(`
        SELECT verification_token_hash FROM core.tenant_domains WHERE tenant_id = $1 AND id = $2
      `, [tenantId, id])
      const proof = await requireSecrets().getWithin(tx, domainSecret(tenantId, id))
      if (!proof || digestOpaqueToken(proof) !== row?.verification_token_hash) {
        throw new WfError('plugin.unavailable', 'The domain verification proof is unavailable')
      }
      return { current, proof, tenantId }
    })
    if (!snapshot.proof) return jsonResponse(snapshot.current.body, 200, { ...noStore, ETag: snapshot.current.etag })
    await consumeRateLimit({ namespace: 'domain-verify', subject: snapshot.tenantId, limit: 12, windowMs: 60_000 })
    if (!await checkProof({ method, hostname: snapshot.current.body.hostname, proof: snapshot.proof, signal: request.signal })) {
      throw new WfError('validation.domain_proof', 'The current proof was not found at the domain')
    }
    const result = await mutate(async (tx, { tenantId }) => {
      const current = await loadDomain(tx, tenantId, id, true)
      checkRevision(request, current.etag)
      const [row] = await tx.query(`
        UPDATE core.tenant_domains SET verified_at = clock_timestamp(), updated_at = clock_timestamp(), revision = revision + 1
        WHERE tenant_id = $1 AND id = $2 RETURNING ${columns}, ${revisionColumn}
      `, [tenantId, id])
      await tx.emit('domain.verified', { method }, { subject: { type: 'domain', id } })
      return versioned('domain', row, readDomain)
    })
    return jsonResponse(result.body, 200, { ...noStore, ETag: result.etag })
  }), {
    path: detail, method: 'delete', operationId: 'archiveTenantDomain', summary: 'Archive an organization domain',
    authentication: 'required', parameters: [key, ifMatch], responses: { 204: { description: 'Domain archived' } },
    async handler({ request, params }) {
      const id = domainIdSchema.parse(params.id)
      await mutate(async (tx, { tenantId }) => {
        const current = await loadDomain(tx, tenantId, id, true)
        checkRevision(request, current.etag)
        if (current.body.archivedAt !== null) return
        await tx.query(`
          UPDATE core.tenant_domains SET archived_at = clock_timestamp(), updated_at = clock_timestamp(), revision = revision + 1
          WHERE tenant_id = $1 AND id = $2
        `, [tenantId, id])
        await tx.emit('domain.archived', {}, { subject: { type: 'domain', id } })
      })
      return new Response(null, { status: 204, headers: noStore })
    },
  }]
}
