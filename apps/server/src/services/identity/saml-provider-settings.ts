import { X509Certificate } from 'node:crypto'
import { v } from '@oxog/vld'
import { appendAudit, federatedRoleMappingSchema, newId, samlProviderIdSchema, WfError } from '@wrongform/kernel'
import type { SqlExecutor } from '@wrongform/kernel'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'
import { canonicalJsonHash } from '../canonical-json.js'
import { page, pagination, paging } from '../tenancy/pagination.js'
import { checkRevision, etagHeader, ifMatch, recordTag, revisionColumn } from '../tenancy/record-revision.js'
import { tenantManagement } from '../tenancy/tenant-management.js'
import type { TenantManagementKernel } from '../tenancy/tenant-management.js'
import { validateFederatedMapping } from './federated-provider-settings.js'
import { samlMetadataUrl, samlServiceProvider } from './saml-addresses.js'

const collection = '/api/v1/tenant/saml-providers'
const item = `${collection}/{id}` as const
const noStore = { 'Cache-Control': 'no-store' }
const id = samlProviderIdSchema
const providerId = { in: 'path', name: 'id', required: true, schema: id } as const
const identifier = v.string().min(1).max(1024).regex(/^[^\s\p{Cc}]+$/u)
const entryPoint = v.string().max(2048).refine(value => {
  const address = URL.parse(value)
  return address?.protocol === 'https:' && !address.username && !address.password && !address.hash &&
    !address.searchParams.has('SAMLRequest') && !address.searchParams.has('RelayState')
}, 'Expected an HTTPS SAML sign-in URL.')
const pem = v.string().trim().min(1).max(16_384).regex(/^-----BEGIN CERTIFICATE-----\r?\n(?:[A-Za-z0-9+/]+={0,2}\r?\n)+-----END CERTIFICATE-----$/u)
const certificates = v.array(pem).min(1).max(5)
const shape = {
  name: v.string().trim().min(1).max(120), idpEntityId: identifier, entryPoint, certificates,
  emailAttribute: identifier, nameAttribute: identifier.nullable(), claimMapping: federatedRoleMappingSchema,
}
const createProvider = v.strictObject(shape)
const updateProvider = createProvider.extend({ enabled: v.boolean() }).partial()
  .refine(value => Object.keys(value).length > 0, 'Choose at least one provider setting to update.')
const provider = v.strictObject({ id, ...shape, enabled: v.boolean(), createdAt: v.iso.datetime(), updatedAt: v.iso.datetime(),
  entityId: v.string(), callbackUrl: v.string(), metadataUrl: v.string() })
const stored = createProvider.extend({ id, enabled: v.boolean(), createdAt: v.date(), updatedAt: v.date(),
  revision: v.string().regex(/^[1-9][0-9]{0,18}$/u) })
const columns = `id, name, idp_entity_id AS "idpEntityId", entry_point AS "entryPoint", certificates,
  email_attribute AS "emailAttribute", name_attribute AS "nameAttribute", claim_mapping AS "claimMapping", enabled,
  created_at AS "createdAt", updated_at AS "updatedAt", ${revisionColumn}`
const providerResponse = { description: 'SAML provider settings', schema: provider, headers: etagHeader }

function normalizeCertificates(values: readonly string[], now: Date): string[] {
  const time = now.getTime()
  const seen = new Set<string>()
  const normalized: string[] = []
  for (const value of values) {
    try {
      const certificate = new X509Certificate(value)
      if (certificate.validFromDate.getTime() > time || certificate.validToDate.getTime() <= time || seen.has(certificate.fingerprint256)) {
        throw new Error('Invalid SAML certificate')
      }
      normalized.push(certificate.toString().trim())
      seen.add(certificate.fingerprint256)
    } catch { throw new WfError('validation.saml_certificate', 'Choose distinct, currently valid SAML signing certificates') }
  }
  return normalized
}

async function validateUnique(tx: SqlExecutor, tenantId: string, entityId: string, existingId: string | null = null) {
  const [duplicate] = await tx.query(`SELECT id FROM core.saml_providers
    WHERE tenant_id = $1 AND idp_entity_id = $2 AND ($3::text IS NULL OR id <> $3)`, [tenantId, entityId, existingId])
  if (duplicate) throw new WfError('conflict.saml_provider_exists', 'The identity provider is already registered')
}

export function createSamlProviderSettingsRoutes(kernel: TenantManagementKernel, publicUrl: string): readonly HttpRoute[] {
  const canonical = new URL(publicUrl)
  const { read, mutate } = tenantManagement(kernel, 'tenant:manage', 'session')

  function readProvider(raw: unknown) {
    if (!raw) throw new WfError('saml_provider.not_found', 'The SAML provider was not found')
    const { revision, createdAt, updatedAt, ...rest } = stored.parse(raw)
    return { body: { ...rest, createdAt: createdAt.toISOString(), updatedAt: updatedAt.toISOString() }, etag: recordTag(['saml-provider', rest.id, revision]) }
  }

  async function tenantSlug(tx: SqlExecutor, tenantId: string) {
    const [tenant] = await tx.query('SELECT slug FROM core.tenants WHERE id = $1', [tenantId])
    return v.string().parse(tenant?.slug)
  }

  function details(tenantId: string, slug: string, { body }: ReturnType<typeof readProvider>) {
    return { ...body, ...samlServiceProvider(canonical, tenantId, body.id), metadataUrl: samlMetadataUrl(canonical, slug, body.id) }
  }

  return [{
    path: collection, method: 'get', operationId: 'listSamlProviders', summary: 'List the organization’s SAML providers',
    authentication: 'required', parameters: paging,
    responses: { 200: { description: 'SAML providers', schema: v.strictObject({ items: v.array(provider), nextCursor: v.string().nullable() }) } },
    async handler({ request }) {
      const { limit, after } = pagination(request, 'saml-providers', id)
      const result = await read(async (tx, { tenantId }) => {
        const slug = await tenantSlug(tx, tenantId)
        const rows = await tx.query(`SELECT ${columns} FROM core.saml_providers WHERE tenant_id = $1 AND ($2::text IS NULL OR id > $2)
          ORDER BY id LIMIT $3`, [tenantId, after, limit + 1])
        return page('saml-providers', rows.map(raw => details(tenantId, slug, readProvider(raw))), limit)
      })
      return jsonResponse(result, 200, noStore)
    },
  }, {
    path: item, method: 'get', operationId: 'getSamlProvider', summary: 'Read a SAML provider',
    authentication: 'required', parameters: [providerId], responses: { 200: providerResponse },
    async handler({ params }) {
      const result = await read(async (tx, scope) => {
        const [row] = await tx.query(`SELECT ${columns} FROM core.saml_providers WHERE tenant_id = $1 AND id = $2`,
          [scope.tenantId, id.parse(params.id)])
        const current = readProvider(row)
        return { body: details(scope.tenantId, await tenantSlug(tx, scope.tenantId), current), etag: current.etag }
      })
      return jsonResponse(result.body, 200, { ...noStore, ETag: result.etag })
    },
  }, jsonBodyRoute({
    path: collection, method: 'post', operationId: 'createSamlProvider', summary: 'Configure a SAML provider',
    authentication: 'required', body: createProvider, maxBodyBytes: 128 * 1024, responses: { 201: providerResponse },
  }, async (_event, input) => {
    const result = await mutate(async (tx, scope, allowed) => {
      const { tenantId } = scope
      const providerId = newId('sam')
      const signing = normalizeCertificates(input.certificates, scope.now)
      await validateFederatedMapping(tx, tenantId, allowed, input.claimMapping, 'saml')
      await validateUnique(tx, tenantId, input.idpEntityId)
      const [row] = await tx.query(`INSERT INTO core.saml_providers
        (id, tenant_id, name, idp_entity_id, entry_point, certificates, email_attribute, name_attribute, claim_mapping)
        VALUES ($1,$2,$3,$4,$5,$6::text[],$7,$8,$9::jsonb) RETURNING ${columns}`,
      [providerId, tenantId, input.name, input.idpEntityId, new URL(input.entryPoint).href, signing, input.emailAttribute, input.nameAttribute, input.claimMapping])
      await appendAudit(tx, { tenantId, actor: { type: scope.actor.kind, id: scope.actor.id }, action: 'saml_provider.created',
        subject: { type: 'saml_provider', id: providerId }, data: {}, occurredAt: scope.now.toISOString() })
      const current = readProvider(row)
      return { body: details(tenantId, await tenantSlug(tx, tenantId), current), etag: current.etag }
    })
    return jsonResponse(result.body, 201, { ...noStore, ETag: result.etag })
  }), jsonBodyRoute({
    path: item, method: 'patch', operationId: 'updateSamlProvider', summary: 'Update a SAML provider',
    authentication: 'required', parameters: [providerId, ifMatch], body: updateProvider, maxBodyBytes: 128 * 1024,
    responses: { 200: providerResponse },
  }, async ({ request, params }, input) => {
    const providerId = id.parse(params.id)
    const result = await mutate(async (tx, scope, allowed) => {
      const { tenantId } = scope
      const [raw] = await tx.query(`SELECT ${columns} FROM core.saml_providers WHERE tenant_id = $1 AND id = $2 FOR UPDATE`, [tenantId, providerId])
      const current = readProvider(raw)
      checkRevision(request, current.etag)
      const previous = current.body
      const next = {
        ...previous, name: input.name ?? previous.name, entryPoint: new URL(input.entryPoint ?? previous.entryPoint).href,
        certificates: input.certificates ? normalizeCertificates(input.certificates, scope.now) : previous.certificates,
        idpEntityId: input.idpEntityId ?? previous.idpEntityId, emailAttribute: input.emailAttribute ?? previous.emailAttribute,
        nameAttribute: input.nameAttribute === undefined ? previous.nameAttribute : input.nameAttribute,
        claimMapping: input.claimMapping ?? previous.claimMapping, enabled: input.enabled ?? previous.enabled,
      }
      if (canonicalJsonHash(next) === canonicalJsonHash(previous)) return { body: details(tenantId, await tenantSlug(tx, tenantId), current), etag: current.etag }
      if (input.enabled === true) normalizeCertificates(next.certificates, scope.now)
      if (input.claimMapping !== undefined || input.enabled === true) await validateFederatedMapping(tx, tenantId, allowed, next.claimMapping, 'saml')
      await validateUnique(tx, tenantId, next.idpEntityId, providerId)
      const [row] = await tx.query(`UPDATE core.saml_providers SET name = $3, idp_entity_id = $4, entry_point = $5,
        certificates = $6::text[], email_attribute = $7, name_attribute = $8, claim_mapping = $9::jsonb, enabled = $10,
        revision = revision + 1, updated_at = statement_timestamp() WHERE tenant_id = $1 AND id = $2 RETURNING ${columns}`,
      [tenantId, providerId, next.name, next.idpEntityId, next.entryPoint, next.certificates, next.emailAttribute, next.nameAttribute, next.claimMapping, next.enabled])
      await appendAudit(tx, { tenantId, actor: { type: scope.actor.kind, id: scope.actor.id }, action: 'saml_provider.updated',
        subject: { type: 'saml_provider', id: providerId }, data: {}, occurredAt: scope.now.toISOString() })
      const changed = readProvider(row)
      return { body: details(tenantId, await tenantSlug(tx, tenantId), changed), etag: changed.etag }
    })
    return jsonResponse(result.body, 200, { ...noStore, ETag: result.etag })
  })]
}
