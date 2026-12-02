import { v } from '@oxog/vld'
import { newId, WfError } from '@wrongform/kernel'
import type { SqlExecutor } from '@wrongform/kernel'
import {
  accessLinkIdSchema, accessLinkRecordSchema, accessLinksPageSchema, createAccessLinkSchema, issuedAccessLinkSchema, updateAccessLinkSchema,
} from '../../api/schemas/access-links.js'
import { formIdSchema } from '../../api/schemas/forms.js'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpParameter, HttpRoute } from '../../http/route.js'
import { canonicalJsonHash } from '../canonical-json.js'
import { withFormScope } from '../forms/form-access.js'
import { loadForm } from '../forms/form-records.js'
import { idempotencyKey, replayCreation } from '../tenancy/creation-requests.js'
import { page, pagination, paging } from '../tenancy/pagination.js'
import { checkRevision, etagHeader, ifMatch } from '../tenancy/record-revision.js'
import type { TenantManagementKernel } from '../tenancy/tenant-management.js'
import { createAccessToken } from './access-link.js'
import { checkLinkConstraints, encodeLinkPrefill, linkAddress, linkColumns, readLink, readTenantSlug } from './link-records.js'

const linksPath = '/api/v1/forms/{id}/links'
const linkPath = `${linksPath}/{lid}` as const
const formParam: HttpParameter = { in: 'path', name: 'id', required: true, schema: formIdSchema }
const linkParam: HttpParameter = { in: 'path', name: 'lid', required: true, schema: accessLinkIdSchema }
const collection = 'form-access-links'
const noStore = { 'Cache-Control': 'no-store' }
const receipt = v.strictObject({ id: accessLinkIdSchema })
const changed = { 200: { description: 'Updated link metadata', schema: accessLinkRecordSchema, headers: etagHeader } }

function linkResponse(link: ReturnType<typeof readLink>) {
  return jsonResponse(link, 200, { ...noStore, ETag: link.etag })
}

async function selectLink(sql: SqlExecutor, tenantId: string, formId: string, id: string, lock = false) {
  const [row] = await sql.query(`
    SELECT ${linkColumns} FROM core.access_links
    WHERE tenant_id = $1 AND form_id = $2 AND id = $3
    ${lock ? 'FOR UPDATE' : ''}
  `, [tenantId, formId, id])
  return row
}

export function createFormLinkRoutes(kernel: TenantManagementKernel, publicUrl: string): readonly HttpRoute[] {
  const withScope = withFormScope(kernel)
  return [{
    path: linksPath, method: 'get', operationId: 'listFormAccessLinks', summary: 'List links for a form',
    authentication: 'required', parameters: [formParam, ...paging],
    responses: { 200: { description: 'Page of link metadata', schema: accessLinksPageSchema } },
    async handler({ request, params }) {
      const formId = formIdSchema.parse(params.id)
      const { limit, after } = pagination(request, collection, accessLinkIdSchema)
      return withScope(async (tx, scope) => {
        await loadForm(tx, scope, formId, 'links:manage')
        const slug = await readTenantSlug(tx, scope.tenantId)
        const rows = await tx.query(`
          SELECT ${linkColumns} FROM core.access_links
          WHERE tenant_id = $1 AND form_id = $2 AND ($3::text IS NULL OR id < $3)
          ORDER BY id DESC LIMIT $4
        `, [scope.tenantId, formId, after, limit + 1])
        return jsonResponse(page(collection, rows.map(row => readLink(row, slug, publicUrl)), limit), 200, noStore)
      })
    },
  }, jsonBodyRoute({
    path: linksPath, method: 'post', operationId: 'createFormAccessLink', summary: 'Create a token link',
    authentication: 'required', parameters: [formParam, idempotencyKey], body: createAccessLinkSchema, maxBodyBytes: 65_536,
    responses: { 201: { description: 'Link metadata and first issuance address', schema: issuedAccessLinkSchema } },
  }, async ({ request, params }, input) => {
    const formId = formIdSchema.parse(params.id)
    return withScope(async (tx, scope) => {
      const { tenantId, actor } = scope
      await loadForm(tx, scope, formId, 'links:manage', true)
      const slug = await readTenantSlug(tx, tenantId)
      const { kind, prefill = {}, lockedKeys = [], recipient = null, opensAt = null, closesAt = null } = input
      const maxSubmissions = input.maxSubmissions === undefined ? (kind === 'single_use' ? 1 : null) : input.maxSubmissions
      checkLinkConstraints({ kind, recipient, opensAt, closesAt, maxSubmissions, usedCount: 0 })
      let url: string | null = null
      const { id } = await replayCreation(tx, { tenantId, actorId: actor.id, operation: 'form.link.create' },
        request.headers.get('idempotency-key'), [formId, canonicalJsonHash(input)], receipt, async () => {
          const id = newId('lnk')
          const { token, tokenHash } = createAccessToken()
          await tx.query(`
            INSERT INTO core.access_links
              (id, tenant_id, form_id, kind, token_hash, prefill, locked_keys, recipient, opens_at, closes_at, max_submissions, created_by)
            VALUES ($1,$2,$3,$4,$5,$6::text::jsonb,$7,$8::jsonb,$9,$10,$11,$12)
          `, [id, tenantId, formId, kind, tokenHash, encodeLinkPrefill(prefill), lockedKeys, recipient, opensAt, closesAt, maxSubmissions, actor.id])
          await tx.emit('link.created', { formId, kind }, { subject: { type: 'access_link', id } })
          url = linkAddress(publicUrl, '/l/' + token)
          return { id }
        })
      const link = readLink(await selectLink(tx, tenantId, formId, id), slug, publicUrl)
      return jsonResponse({ link, url }, 201, noStore)
    })
  }), jsonBodyRoute({
    path: linkPath, method: 'patch', operationId: 'updateFormAccessLink', summary: 'Update link limits and availability',
    authentication: 'required', parameters: [formParam, linkParam, ifMatch], body: updateAccessLinkSchema,
    maxBodyBytes: 65_536, responses: changed,
  }, async ({ request, params }, input) => {
    const formId = formIdSchema.parse(params.id)
    const id = accessLinkIdSchema.parse(params.lid)
    return withScope(async (tx, scope) => {
      const { tenantId } = scope
      await loadForm(tx, scope, formId, 'links:manage', true)
      const slug = await readTenantSlug(tx, tenantId)
      const current = readLink(await selectLink(tx, tenantId, formId, id, true), slug, publicUrl)
      checkRevision(request, current.etag)
      if (current.status === 'revoked') throw new WfError('conflict.link_revoked', 'A revoked link cannot be changed')
      const {
        status = current.status, prefill = current.prefill, lockedKeys = current.lockedKeys,
        opensAt = current.opensAt, closesAt = current.closesAt, maxSubmissions = current.maxSubmissions,
      } = input
      checkLinkConstraints({ ...current, opensAt, closesAt, maxSubmissions })
      const [row] = await tx.query(`
        UPDATE core.access_links SET status = $4, prefill = $5::text::jsonb, locked_keys = $6,
          opens_at = $7, closes_at = $8, max_submissions = $9, updated_at = clock_timestamp()
        WHERE tenant_id = $1 AND form_id = $2 AND id = $3 RETURNING ${linkColumns}
      `, [tenantId, formId, id, status, encodeLinkPrefill(prefill), lockedKeys, opensAt, closesAt, maxSubmissions])
      return linkResponse(readLink(row, slug, publicUrl))
    })
  }), {
    path: linkPath, method: 'delete', operationId: 'revokeFormAccessLink', summary: 'Permanently revoke a token link',
    authentication: 'required', parameters: [formParam, linkParam, ifMatch], responses: changed,
    async handler({ request, params }) {
      const formId = formIdSchema.parse(params.id)
      const id = accessLinkIdSchema.parse(params.lid)
      return withScope(async (tx, scope) => {
        const { tenantId } = scope
        await loadForm(tx, scope, formId, 'links:manage', true)
        const slug = await readTenantSlug(tx, tenantId)
        const current = readLink(await selectLink(tx, tenantId, formId, id, true), slug, publicUrl)
        checkRevision(request, current.etag)
        if (current.kind === 'public') throw new WfError('validation.public_link_pause', 'The public link can be paused')
        if (current.status === 'revoked') return linkResponse(current)
        const [row] = await tx.query(`
          UPDATE core.access_links SET status = 'revoked', updated_at = clock_timestamp()
          WHERE tenant_id = $1 AND form_id = $2 AND id = $3 RETURNING ${linkColumns}
        `, [tenantId, formId, id])
        await tx.emit('link.revoked', { formId, kind: current.kind }, { subject: { type: 'access_link', id } })
        return linkResponse(readLink(row, slug, publicUrl))
      })
    },
  }]
}
