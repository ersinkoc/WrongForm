import { v } from '@oxog/vld'
import { newId, WfError } from '@wrongform/kernel'
import type { OutboxTransaction, SqlExecutor, WrongformKernel } from '@wrongform/kernel'
import { createDatasetSchema, datasetIdSchema, datasetPageSchema, datasetSchema, updateDatasetSchema } from '../../api/schemas/datasets.js'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpParameter, HttpRoute } from '../../http/route.js'
import { idempotencyKey, replayCreation } from '../tenancy/creation-requests.js'
import { page, pagination, paging } from '../tenancy/pagination.js'
import { checkRevision, etagHeader, ifMatch, recordTag, revisionColumn, versioned } from '../tenancy/record-revision.js'
import { tenantManagement } from '../tenancy/tenant-management.js'

const path = '/api/v1/datasets'
const detail = `${path}/{id}` as const
const noStore = { 'Cache-Control': 'no-store' }
const columns = `id, key, name, columns, row_key_column AS "rowKeyColumn", active_version AS "activeVersion", row_count AS "rowCount",
  archived_at AS "archivedAt", created_at AS "createdAt", updated_at AS "updatedAt"`
const key: HttpParameter = { in: 'path', name: 'id', required: true, schema: datasetIdSchema }
const archived: HttpParameter = { in: 'query', name: 'archived', required: false, schema: v.enum(['true', 'false']) }
const row = datasetSchema.extend({ archivedAt: v.date().nullable(), createdAt: v.date(), updatedAt: v.date() })
const response = { 200: { description: 'Dataset settings', schema: datasetSchema, headers: etagHeader } }
type Dataset = v.infer<typeof datasetSchema>

function readRecord(value: unknown): Dataset {
  const { archivedAt, createdAt, updatedAt, ...record } = row.parse(value)
  return { ...record, archivedAt: archivedAt?.toISOString() ?? null, createdAt: createdAt.toISOString(), updatedAt: updatedAt.toISOString() }
}

function checkRowKey({ columns, rowKeyColumn }: Pick<Dataset, 'columns' | 'rowKeyColumn'>) {
  if (!columns.some(column => column.key === rowKeyColumn)) {
    throw new WfError('validation.dataset_row_key', 'The row key must refer to a declared column')
  }
}

async function loadDataset(tx: SqlExecutor, tenantId: string, id: string, lock = false) {
  const [record] = await tx.query(`
    SELECT ${columns}, ${revisionColumn} FROM core.datasets WHERE tenant_id = $1 AND id = $2 ${lock ? 'FOR UPDATE' : ''}
  `, [tenantId, id])
  return versioned('dataset', record, readRecord)
}

async function updateDataset(tx: OutboxTransaction, tenantId: string, dataset: Dataset, archive: boolean) {
  const { id, name, columns: definition, rowKeyColumn } = dataset
  const [record] = await tx.query(`
    UPDATE core.datasets SET name = $3, columns = $4::text::jsonb, row_key_column = $5,
      archived_at = CASE WHEN $6 THEN clock_timestamp() ELSE NULL END,
      revision = revision + 1, updated_at = clock_timestamp()
    WHERE tenant_id = $1 AND id = $2 RETURNING ${columns}, ${revisionColumn}
  `, [tenantId, id, name, JSON.stringify(definition), rowKeyColumn, archive])
  await tx.emit(archive ? 'dataset.archived' : dataset.archivedAt ? 'dataset.restored' : 'dataset.updated', {}, { subject: { type: 'dataset', id } })
  return versioned('dataset', record, readRecord)
}

export function createDatasetRoutes(kernel: Pick<WrongformKernel, 'requests' | 'events'>): readonly HttpRoute[] {
  const { read, mutate } = tenantManagement(kernel, 'datasets:manage')
  return [{
    path, method: 'get', operationId: 'listDatasets', summary: 'List organization datasets',
    authentication: 'required', parameters: [...paging, archived], responses: { 200: { description: 'Dataset page', schema: datasetPageSchema } },
    async handler({ request }) {
      const { limit, after } = pagination(request, 'datasets', datasetIdSchema)
      const archivedOnly = new URL(request.url).searchParams.get('archived') === 'true'
      const records = await read((tx, { tenantId }) => tx.query(`
        SELECT ${columns} FROM core.datasets WHERE tenant_id = $1 AND ($2::text IS NULL OR id > $2)
          AND archived_at IS ${archivedOnly ? 'NOT ' : ''}NULL ORDER BY id LIMIT $3
      `, [tenantId, after, limit + 1]))
      return jsonResponse(page('datasets', records.map(readRecord), limit), 200, noStore)
    },
  }, jsonBodyRoute({
    path, method: 'post', operationId: 'createDataset', summary: 'Create a typed organization dataset',
    authentication: 'required', parameters: [idempotencyKey], body: createDatasetSchema, maxBodyBytes: 24 * 1024,
    responses: { 201: { description: 'Created dataset', schema: datasetSchema, headers: etagHeader } },
  }, async ({ request }, input) => {
    checkRowKey(input)
    const serialized = JSON.stringify(input.columns)
    const result = await mutate((tx, { tenantId, actor }) => replayCreation(tx, { tenantId, actorId: actor.id, operation: 'dataset.create' },
      request.headers.get('idempotency-key'), [input.key, input.name, input.rowKeyColumn, serialized], datasetSchema, async () => {
        const id = newId('ds')
        const [record] = await tx.query(`
          INSERT INTO core.datasets (id, tenant_id, key, name, columns, row_key_column)
          VALUES ($1, $2, $3, $4, $5::text::jsonb, $6)
          ON CONFLICT (tenant_id, key) DO NOTHING RETURNING ${columns}
        `, [id, tenantId, input.key, input.name, serialized, input.rowKeyColumn])
        if (!record) throw new WfError('conflict.dataset_key', 'The dataset key is already in use')
        await tx.emit('dataset.created', {}, { subject: { type: 'dataset', id } })
        return readRecord(record)
      }))
    return jsonResponse(result, 201, { ...noStore, ETag: recordTag(['dataset', result.id, '1']) })
  }), {
    path: detail, method: 'get', operationId: 'getDataset', summary: 'Read an organization dataset',
    authentication: 'required', parameters: [key], responses: response,
    async handler({ params }) {
      const current = await read((tx, { tenantId }) => loadDataset(tx, tenantId, datasetIdSchema.parse(params.id)))
      return jsonResponse(current.body, 200, { ...noStore, ETag: current.etag })
    },
  }, jsonBodyRoute({
    path: detail, method: 'patch', operationId: 'updateDataset', summary: 'Update or restore an organization dataset',
    authentication: 'required', parameters: [key, ifMatch], body: updateDatasetSchema, maxBodyBytes: 24 * 1024, responses: response,
  }, async ({ request, params }, input) => {
    const id = datasetIdSchema.parse(params.id)
    const result = await mutate(async (tx, { tenantId }) => {
      const current = await loadDataset(tx, tenantId, id, true)
      checkRevision(request, current.etag)
      const record = current.body
      if (record.archivedAt !== null && input.archived !== false) {
        throw new WfError('conflict.dataset_archived', 'Restore the dataset before editing its settings')
      }
      const next = { ...record, name: input.name ?? record.name, columns: input.columns ?? record.columns,
        rowKeyColumn: input.rowKeyColumn ?? record.rowKeyColumn }
      const changed = next.rowKeyColumn !== record.rowKeyColumn || JSON.stringify(next.columns) !== JSON.stringify(record.columns)
      if (changed) {
        if (record.activeVersion > 0) throw new WfError('conflict.dataset_columns', 'Columns are fixed once rows have been imported')
        checkRowKey(next)
      }
      if (!changed && next.name === record.name && !record.archivedAt) return current
      return updateDataset(tx, tenantId, next, false)
    })
    return jsonResponse(result.body, 200, { ...noStore, ETag: result.etag })
  }), {
    path: detail, method: 'delete', operationId: 'archiveDataset', summary: 'Archive an organization dataset and keep its row versions',
    authentication: 'required', parameters: [key, ifMatch], responses: { 204: { description: 'Dataset archived' } },
    async handler({ request, params }) {
      await mutate(async (tx, { tenantId }) => {
        const current = await loadDataset(tx, tenantId, datasetIdSchema.parse(params.id), true)
        checkRevision(request, current.etag)
        if (!current.body.archivedAt) await updateDataset(tx, tenantId, current.body, true)
      })
      return new Response(null, { status: 204, headers: noStore })
    },
  }]
}
