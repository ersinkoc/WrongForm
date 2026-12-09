import { createHash } from 'node:crypto'
import { v } from '@oxog/vld'
import { WfError } from '@wrongform/kernel'
import type { OutboxTransaction, SqlExecutor, TenantContentRouter, WrongformKernel } from '@wrongform/kernel'
import { datasetIdSchema, datasetSchema } from '../../api/schemas/datasets.js'
import { jsonResponse, readLimitedText } from '../../http/json.js'
import type { HttpParameter, HttpRoute } from '../../http/route.js'
import { idempotencyKey, replayCreation } from '../tenancy/creation-requests.js'
import { paging } from '../tenancy/pagination.js'
import { checkRevision, etagHeader, ifMatch, revisionColumn, versioned } from '../tenancy/record-revision.js'
import { tenantManagement } from '../tenancy/tenant-management.js'
import { datasetRowLimit, parseDatasetRows } from './import-rows.js'
import type { DatasetImportFormat, DatasetImportRow } from './import-rows.js'
import { datasetColumns, loadDataset, readDataset } from './records.js'
import type { Dataset } from './records.js'
import { indexDatasetVersion } from './search.js'

const path = '/api/v1/datasets/{id}/rows'
const datasetParameter: HttpParameter = { in: 'path', name: 'id', required: true, schema: datasetIdSchema }
const modes = v.enum(['replace', 'upsert'])
const modeParameter: HttpParameter = { in: 'query', name: 'mode', required: true, schema: modes }
const cursorParameter: HttpParameter = {
  in: 'query', name: 'cursor', required: false, schema: v.string().max(4_608).regex(/^[A-Za-z0-9_-]+$/u),
}
const rowKey = v.string().min(1).max(512)
const version = v.number().int().min(0)
const cursorSchema = v.tuple([datasetIdSchema, version, rowKey])
const storedRow = v.strictObject({ rowKey, data: v.record(v.union([v.string(), v.number(), v.boolean(), v.null()])) })
const rowsPage = v.strictObject({ version, items: v.array(storedRow), nextCursor: v.string().nullable() })
const importResult = v.strictObject({ value: datasetSchema, etag: etagHeader.ETag })
const noStore = { 'Cache-Control': 'no-store' }
const maxBytes = 20 * 1024 * 1024
const batchSize = 500
type ImportMode = v.infer<typeof modes>

function afterRow(request: Request, dataset: Dataset): string | null {
  const cursor = new URL(request.url).searchParams.get('cursor')
  if (cursor === null) return null
  let parsed: unknown
  try {
    const bytes = Buffer.from(cursor, 'base64url')
    if (bytes.toString('base64url') === cursor) parsed = JSON.parse(bytes.toString('utf8'))
  } catch { /* Invalid cursors return the same problem response. */ }
  const found = cursorSchema.safeParse(parsed)
  if (!found.success || found.data[0] !== dataset.id) throw new WfError('validation.cursor', 'Invalid dataset row cursor')
  if (found.data[1] !== dataset.activeVersion) throw new WfError('conflict.dataset_version', 'The dataset rows have changed')
  return found.data[2]
}

function importFormat(request: Request): DatasetImportFormat {
  const format = request.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase()
  if (format === 'text/csv') return 'csv'
  if (format === 'application/json') return 'json'
  throw new WfError('http.unsupported_media_type', 'Send the dataset as CSV or JSON')
}

async function insertRows(tx: SqlExecutor, tenantId: string, id: string, version: number, rows: readonly DatasetImportRow[]) {
  await tx.query(`
    INSERT INTO core.dataset_rows (tenant_id, dataset_id, version, row_key, data)
    SELECT $1, $2, $3, source."rowKey", source.data
    FROM jsonb_to_recordset($4::text::jsonb) AS source("rowKey" text, data jsonb)
  `, [tenantId, id, version, JSON.stringify(rows)])
}

const remainingRows = `FROM core.dataset_rows AS prior
  WHERE prior.tenant_id = $1 AND prior.dataset_id = $2 AND prior.version = $4
    AND NOT EXISTS (SELECT 1 FROM core.dataset_rows AS next
      WHERE next.tenant_id = $1 AND next.dataset_id = $2 AND next.version = $3 AND next.row_key = prior.row_key)`

async function importDataset(tx: OutboxTransaction, tenantId: string, current: Dataset, mode: ImportMode,
  format: DatasetImportFormat, text: string) {
  const { id, activeVersion } = current
  const nextVersion = activeVersion + 1
  await tx.query('INSERT INTO core.dataset_versions (tenant_id, dataset_id, version, row_count) VALUES ($1,$2,$3,0)',
    [tenantId, id, nextVersion])
  let rowCount = 0
  let batch: DatasetImportRow[] = []
  for (const row of parseDatasetRows(text, format, current)) {
    batch.push(row)
    rowCount++
    if (batch.length === batchSize) {
      await insertRows(tx, tenantId, id, nextVersion, batch)
      batch = []
    }
  }
  if (batch.length) await insertRows(tx, tenantId, id, nextVersion, batch)
  if (mode === 'upsert' && activeVersion > 0) {
    const identity = [tenantId, id, nextVersion, activeVersion]
    const [remaining] = await tx.query(`SELECT count(*)::int AS count ${remainingRows}`, identity)
    rowCount += v.number().int().nonnegative().parse(remaining?.count)
    if (rowCount > datasetRowLimit) throw new WfError('quota.dataset_rows', 'The combined dataset has more than 100,000 rows')
    await tx.query(`
      INSERT INTO core.dataset_rows (tenant_id, dataset_id, version, row_key, data)
      SELECT $1, $2, $3, prior.row_key, prior.data ${remainingRows}
    `, identity)
  }

  await indexDatasetVersion(tx, tenantId, id, nextVersion, current.columns.filter(column => column.type === 'string').map(column => column.key))
  await tx.query('UPDATE core.dataset_versions SET row_count = $4 WHERE tenant_id = $1 AND dataset_id = $2 AND version = $3',
    [tenantId, id, nextVersion, rowCount])
  const [record] = await tx.query(`
    UPDATE core.datasets SET active_version = $3, row_count = $4, revision = revision + 1, updated_at = clock_timestamp()
    WHERE tenant_id = $1 AND id = $2 RETURNING ${datasetColumns}, ${revisionColumn}
  `, [tenantId, id, nextVersion, rowCount])
  await tx.emit('dataset.imported', { version: nextVersion, rowCount, mode }, { subject: { type: 'dataset', id } })
  const updated = versioned('dataset', record, readDataset)
  return { value: updated.body, etag: updated.etag }
}

export function createDatasetRowRoutes(kernel: Pick<WrongformKernel, 'requests' | 'events'>,
  content?: Pick<TenantContentRouter, 'read' | 'write'>): readonly HttpRoute[] {
  const { read, mutate } = tenantManagement(kernel, 'datasets:manage', undefined, content)
  return [{
    path, method: 'get', operationId: 'listDatasetRows', summary: 'List the active organization dataset rows',
    authentication: 'required', parameters: [datasetParameter, ...paging.filter(parameter => parameter.name === 'limit'), cursorParameter],
    responses: { 200: { description: 'Active dataset rows', schema: rowsPage } },
    async handler({ request, params }) {
      const id = datasetIdSchema.parse(params.id)
      const limit = Number(new URL(request.url).searchParams.get('limit') ?? 50)
      const result = await read(async (tx, { tenantId }) => {
        const { body: dataset } = await loadDataset(tx, tenantId, id)
        const after = afterRow(request, dataset)
        const active = dataset.activeVersion
        const rows = await tx.query(`
          SELECT row_key AS "rowKey", data FROM core.dataset_rows
          WHERE tenant_id = $1 AND dataset_id = $2 AND version = $3 AND ($4::text IS NULL OR row_key > $4)
          ORDER BY row_key LIMIT $5
        `, [tenantId, id, active, after, limit + 1])
        const items = rows.slice(0, limit).map(row => storedRow.parse(row))
        const last = items.at(-1)
        const nextCursor = rows.length > limit && last ? Buffer.from(JSON.stringify([id, active, last.rowKey])).toString('base64url') : null
        return { version: active, items, nextCursor }
      })
      return jsonResponse(result, 200, noStore)
    },
  }, {
    path, method: 'put', operationId: 'importDatasetRows', summary: 'Import typed CSV or JSON into a new dataset version',
    authentication: 'required', parameters: [datasetParameter, modeParameter, ifMatch, idempotencyKey],
    responses: { 200: { description: 'Dataset after import', schema: datasetSchema, headers: etagHeader } },
    async handler({ request, params }) {
      const id = datasetIdSchema.parse(params.id)
      const mode = modes.parse(new URL(request.url).searchParams.get('mode'))
      const format = importFormat(request)
      await read((tx, { tenantId }) => loadDataset(tx, tenantId, id))
      const text = await readLimitedText(request, maxBytes, new TextDecoder('utf-8', { fatal: true })).catch((error: unknown) => {
        if (error instanceof TypeError) throw new WfError('validation.dataset_encoding', 'Use UTF-8 encoded dataset data')
        throw error
      })
      const hash = createHash('sha256').update(text).digest('hex')
      const result = await mutate((tx, { tenantId, actor }) => replayCreation(tx, { tenantId, actorId: actor.id, operation: 'dataset.import' },
        request.headers.get('idempotency-key'), [id, mode, format, hash], importResult, async () => {
          const current = await loadDataset(tx, tenantId, id, true)
          checkRevision(request, current.etag)
          if (current.body.archivedAt !== null) throw new WfError('conflict.dataset_archived', 'Restore the dataset before importing rows')
          return importDataset(tx, tenantId, current.body, mode, format, text)
        }))
      return jsonResponse(result.value, 200, { ...noStore, ETag: result.etag })
    },
  }]
}
