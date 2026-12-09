import { newId, WfError } from '@wrongform/kernel'
import type { TenantContentRouter } from '@wrongform/kernel'
import {
  addScriptVersionSchema, createScriptSchema, scriptDetail, scriptId, scriptPage, scriptSummary, scriptVersion,
  scriptVersionsPage, versionNumber,
} from '../../api/schemas/tenant-scripts.js'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'
import { idempotencyKey, replayCreation } from '../tenancy/creation-requests.js'
import { page, pagination, paging } from '../tenancy/pagination.js'
import { checkRevision, etagHeader, ifMatch } from '../tenancy/record-revision.js'
import { tenantManagement } from '../tenancy/tenant-management.js'
import type { TenantManagementKernel } from '../tenancy/tenant-management.js'
import {
  insertScriptVersion, loadScript, loadScriptVersion, readScript, readVersionSummary, scriptColumns, scriptTag, versionColumns,
} from './draft-records.js'
import { createTenantScriptActivationRoute } from './activation-route.js'
import { createTenantScriptPreviewRoute } from './preview-route.js'

const collection = 'tenant-scripts'
const path = '/api/v1/tenant/scripts'
const detailPath = `${path}/{id}`
const versionsPath = `${detailPath}/versions`
const scriptParam = { name: 'id', in: 'path', required: true, schema: scriptId } as const
const versionParam = { name: 'version', in: 'path', required: true, schema: versionNumber } as const
const summaryResponse = { description: 'Organization script metadata', schema: scriptSummary, headers: etagHeader }
const noStore = { 'Cache-Control': 'no-store' }
// A 32 KiB UTF-8 string can reach 192 KiB through JSON escaping.
const maxBodyBytes = 200 * 1_024

function versionedHeaders(etag: string, location?: string) {
  return { ...noStore, ETag: etag, ...(location && { Location: location }) }
}

export function createTenantScriptRoutes(kernel: TenantManagementKernel, content?: Pick<TenantContentRouter, 'read' | 'write'>): readonly HttpRoute[] {
  const management = tenantManagement(kernel, 'tenant:manage', 'session', content)
  const { read, mutate } = management
  return [createTenantScriptPreviewRoute(read), createTenantScriptActivationRoute(management), {
    path, method: 'get', operationId: 'listTenantScripts', summary: 'List organization scripts',
    authentication: 'required', parameters: paging,
    responses: { 200: { description: 'Script metadata page', schema: scriptPage } },
    async handler({ request }) {
      const { limit, after } = pagination(request, collection, scriptId)
      const rows = await read((tx, { tenantId }) => tx.query(`
        SELECT ${scriptColumns} FROM core.tenant_scripts s WHERE s.tenant_id = $1
          AND ($2::text IS NULL OR s.id > $2) ORDER BY s.id LIMIT $3
      `, [tenantId, after, limit + 1]))
      return jsonResponse(page(collection, rows.map(readScript), limit), 200, noStore)
    },
  }, jsonBodyRoute({
    path, method: 'post', operationId: 'createTenantScript', summary: 'Create a script draft',
    authentication: 'required', parameters: [idempotencyKey], body: createScriptSchema, maxBodyBytes,
    responses: { 201: summaryResponse },
  }, async ({ request }, { kind, name, source }) => {
    const body = await mutate((tx, scope, _allowed, authority) => replayCreation(
      tx, { tenantId: scope.tenantId, actorId: scope.actor.id, operation: 'tenant_script.create' },
      request.headers.get('idempotency-key'), [kind, name, source], scriptSummary, async () => {
        const id = newId('tsc')
        const [created] = await tx.query(`
          INSERT INTO core.tenant_scripts (id, tenant_id, kind, name, created_by) VALUES ($1,$2,$3,$4,$5)
          ON CONFLICT (tenant_id, kind, name) DO NOTHING RETURNING id
        `, [id, scope.tenantId, kind, name, scope.actor.id])
        if (!created) throw new WfError('conflict.tenant_script_name', 'That name is already in use for this type of script')
        await insertScriptVersion(tx, scope, id, kind, 1, source, authority)
        return (await loadScript(tx, scope.tenantId, id)).body
      },
    ))
    return jsonResponse(body, 201, versionedHeaders(scriptTag(body.id, '1'), `${path}/${body.id}`))
  }), {
    path: detailPath, method: 'get', operationId: 'getTenantScript', summary: 'Read an organization script draft',
    authentication: 'required', parameters: [scriptParam],
    responses: { 200: { description: 'The current script draft', schema: scriptDetail, headers: etagHeader } },
    async handler({ params }) {
      const id = scriptId.parse(params.id)
      const current = await read(async (tx, { tenantId }) => {
        const { body, etag } = await loadScript(tx, tenantId, id)
        return { body: { script: body, latest: await loadScriptVersion(tx, tenantId, id, body.latestVersion) }, etag }
      })
      return jsonResponse(current.body, 200, versionedHeaders(current.etag))
    },
  }, {
    path: versionsPath, method: 'get', operationId: 'listTenantScriptVersions', summary: 'List revisions of an organization script',
    authentication: 'required', parameters: [scriptParam, ...paging],
    responses: { 200: { description: 'Script version metadata page', schema: scriptVersionsPage } },
    async handler({ request, params }) {
      const id = scriptId.parse(params.id)
      const history = `tenant-script-versions-${id}`
      const { limit, after } = pagination(request, history, versionNumber)
      const rows = await read(async (tx, { tenantId }) => {
        await loadScript(tx, tenantId, id)
        return tx.query(`
          SELECT ${versionColumns} FROM core.tenant_script_versions WHERE tenant_id = $1 AND script_id = $2
            AND ($3::int IS NULL OR version < $3) ORDER BY version DESC LIMIT $4
        `, [tenantId, id, after, limit + 1])
      })
      const results = page(history, rows.map(row => ({ id: String(row.version), summary: readVersionSummary(row) })), limit)
      return jsonResponse({ items: results.items.map(item => item.summary), nextCursor: results.nextCursor }, 200, noStore)
    },
  }, {
    path: `${versionsPath}/{version}`, method: 'get', operationId: 'getTenantScriptVersion', summary: 'Read an immutable script version',
    authentication: 'required', parameters: [scriptParam, versionParam],
    responses: { 200: { description: 'Script source version', schema: scriptVersion } },
    async handler({ params }) {
      const id = scriptId.parse(params.id)
      const version = Number(versionNumber.parse(params.version))
      const stored = await read((tx, { tenantId }) => loadScriptVersion(tx, tenantId, id, version))
      return jsonResponse(stored, 200, noStore)
    },
  }, jsonBodyRoute({
    path: versionsPath, method: 'post', operationId: 'appendTenantScriptVersion', summary: 'Create a new draft script version',
    authentication: 'required', parameters: [scriptParam, ifMatch], body: addScriptVersionSchema, maxBodyBytes,
    responses: { 200: summaryResponse, 201: summaryResponse },
  }, async ({ request, params }, { source }) => {
    const id = scriptId.parse(params.id)
    const result = await mutate(async (tx, scope, _allowed, authority) => {
      const { tenantId } = scope
      const current = await loadScript(tx, tenantId, id)
      checkRevision(request, current.etag)
      if (current.body.status === 'archived') throw new WfError('conflict.tenant_script_archived', 'The organization script is archived')
      const latest = await loadScriptVersion(tx, tenantId, id, current.body.latestVersion)
      if (latest.source === source) return { ...current, status: 200 }
      const version = latest.version + 1
      if (!versionNumber.safeParse(String(version)).success) throw new WfError('conflict.tenant_script_versions', 'The organization script reached its version limit')
      await insertScriptVersion(tx, scope, id, current.body.kind, version, source, authority)
      await tx.query(`UPDATE core.tenant_scripts SET updated_at = clock_timestamp() WHERE tenant_id = $1 AND id = $2`, [tenantId, id])
      return { ...(await loadScript(tx, tenantId, id)), status: 201 }
    })
    return jsonResponse(result.body, result.status, versionedHeaders(result.etag,
      result.status === 201 ? `${path}/${id}/versions/${result.body.latestVersion}` : undefined))
  })]
}
