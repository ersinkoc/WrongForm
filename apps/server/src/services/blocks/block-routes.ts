import { can, newId, WfError } from '@wrongform/kernel'
import {
  blockIdSchema, blockMetadataSchema, blockSnapshotSchema, blocksPageSchema, blockVersionParamSchema, createBlockSchema, updateBlockSchema,
} from '../../api/schemas/blocks.js'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpParameter, HttpRoute } from '../../http/route.js'
import { withFormScope } from '../forms/form-access.js'
import { idempotencyKey, replayCreation } from '../tenancy/creation-requests.js'
import { page, pagination, paging } from '../tenancy/pagination.js'
import { checkRevision, etagHeader, ifMatch } from '../tenancy/record-revision.js'
import type { TenantManagementKernel } from '../tenancy/tenant-management.js'
import { blockColumns, blockTag, loadBlock, loadBlockFragment, readBlock, writeBlockVersion } from './block-records.js'

const collectionPath = '/api/v1/blocks'
const blockPath = `${collectionPath}/{id}`
const blockId: HttpParameter = { in: 'path', name: 'id', required: true, schema: blockIdSchema }
const versionParam: HttpParameter = { in: 'query', name: 'version', required: false, schema: blockVersionParamSchema }
const noStore = { 'Cache-Control': 'no-store' }

export function createBlockRoutes(kernel: TenantManagementKernel): readonly HttpRoute[] {
  const withScope = withFormScope(kernel)
  const manage: typeof withScope = run => withScope((tx, scope, authority) => {
    if (!can(scope.permissions, 'blocks:manage')) throw new WfError('auth.forbidden', 'Permission to manage tenant blocks is required')
    return run(tx, scope, authority)
  })
  return [{
    path: collectionPath, method: 'get', operationId: 'listBlocks', summary: 'List active reusable blocks',
    authentication: 'required', parameters: paging,
    responses: { 200: { description: 'Active block page', schema: blocksPageSchema } },
    async handler({ request }) {
      const { limit, after } = pagination(request, 'blocks', blockIdSchema)
      const rows = await manage((tx, { tenantId }) => tx.query(`
        SELECT ${blockColumns} FROM core.blocks WHERE tenant_id = $1 AND archived_at IS NULL
          AND ($2::text IS NULL OR id > $2) ORDER BY id LIMIT $3
      `, [tenantId, after, limit + 1]))
      return jsonResponse(page('blocks', rows.map(readBlock), limit), 200, noStore)
    },
  }, jsonBodyRoute({
    path: collectionPath, method: 'post', operationId: 'createBlock', summary: 'Create a reusable block',
    authentication: 'required', parameters: [idempotencyKey], body: createBlockSchema, maxBodyBytes: 1_048_576,
    responses: { 201: { description: 'Block created', schema: blockMetadataSchema, headers: etagHeader } },
  }, async ({ request }, { name, description = '', fragment }) => {
    const block = await manage((tx, { tenantId, actor }) => replayCreation(tx,
      { tenantId, actorId: actor.id, operation: 'block.create' }, request.headers.get('idempotency-key'),
      [name, description, JSON.stringify(fragment)], blockMetadataSchema, async () => {
        const id = newId('blk')
        const [row] = await tx.query(`INSERT INTO core.blocks (id, tenant_id, name, description, current_version)
          VALUES ($1, $2, $3, $4, 1) RETURNING ${blockColumns}`, [id, tenantId, name, description])
        await writeBlockVersion(tx, tenantId, id, 1, fragment)
        return readBlock(row)
      }))
    return jsonResponse(block, 201, { ...noStore, ETag: blockTag(block) })
  }), {
    path: blockPath, method: 'get', operationId: 'readBlockVersion', summary: 'Read one reusable block version',
    authentication: 'required', parameters: [blockId, versionParam],
    responses: { 200: { description: 'Block version', schema: blockSnapshotSchema, headers: etagHeader } },
    async handler({ request, params }) {
      const id = blockIdSchema.parse(params.id)
      const selected = new URL(request.url).searchParams.get('version')
      const snapshot = await manage(async (tx, { tenantId }) => {
        const block = await loadBlock(tx, tenantId, id)
        const version = selected === null ? block.currentVersion : Number(selected)
        return { ...block, version, fragment: await loadBlockFragment(tx, tenantId, id, version) }
      })
      return jsonResponse(snapshot, 200, { ...noStore, ETag: blockTag(snapshot, snapshot.version) })
    },
  }, jsonBodyRoute({
    path: blockPath, method: 'patch', operationId: 'updateBlock', summary: 'Save a new block version',
    authentication: 'required', parameters: [blockId, ifMatch], body: updateBlockSchema, maxBodyBytes: 1_048_576,
    responses: { 200: { description: 'Updated block', schema: blockMetadataSchema, headers: etagHeader } },
  }, async ({ request, params }, update) => {
    if (!Object.keys(update).length) throw new WfError('validation.failed', 'Choose at least one block field to update')
    const id = blockIdSchema.parse(params.id)
    const block = await manage(async (tx, { tenantId }) => {
      const current = await loadBlock(tx, tenantId, id, true)
      checkRevision(request, blockTag(current))
      if (current.archivedAt !== null) throw new WfError('conflict.block_archived', 'The block is archived')
      const version = current.currentVersion + 1
      const fragment = update.fragment ?? await loadBlockFragment(tx, tenantId, id, current.currentVersion)
      await writeBlockVersion(tx, tenantId, id, version, fragment)
      const [row] = await tx.query(`UPDATE core.blocks SET name = $3, description = $4, current_version = $5
        WHERE tenant_id = $1 AND id = $2 RETURNING ${blockColumns}`,
      [tenantId, id, update.name ?? current.name, update.description ?? current.description, version])
      return readBlock(row)
    })
    return jsonResponse(block, 200, { ...noStore, ETag: blockTag(block) })
  }), {
    path: blockPath, method: 'delete', operationId: 'archiveBlock', summary: 'Archive a reusable block',
    authentication: 'required', parameters: [blockId, ifMatch], responses: { 204: { description: 'Block archived' } },
    async handler({ request, params }) {
      const id = blockIdSchema.parse(params.id)
      await manage(async (tx, { tenantId }) => {
        const current = await loadBlock(tx, tenantId, id, true)
        checkRevision(request, blockTag(current))
        if (current.archivedAt === null) await tx.query('UPDATE core.blocks SET archived_at = statement_timestamp() WHERE tenant_id = $1 AND id = $2', [tenantId, id])
      })
      return new Response(null, { status: 204, headers: noStore })
    },
  }]
}
