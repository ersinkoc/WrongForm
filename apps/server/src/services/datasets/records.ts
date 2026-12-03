import { v } from '@oxog/vld'
import type { SqlExecutor } from '@wrongform/kernel'
import { datasetSchema } from '../../api/schemas/datasets.js'
import { revisionColumn, versioned } from '../tenancy/record-revision.js'

export const datasetColumns = `id, key, name, columns, row_key_column AS "rowKeyColumn", active_version AS "activeVersion", row_count AS "rowCount",
  archived_at AS "archivedAt", created_at AS "createdAt", updated_at AS "updatedAt"`
const row = datasetSchema.extend({ archivedAt: v.date().nullable(), createdAt: v.date(), updatedAt: v.date() })
export type Dataset = v.infer<typeof datasetSchema>

export function readDataset(value: unknown): Dataset {
  const { archivedAt, createdAt, updatedAt, ...record } = row.parse(value)
  return { ...record, archivedAt: archivedAt?.toISOString() ?? null, createdAt: createdAt.toISOString(), updatedAt: updatedAt.toISOString() }
}

export async function loadDataset(tx: SqlExecutor, tenantId: string, id: string, lock = false) {
  const [record] = await tx.query(`
    SELECT ${datasetColumns}, ${revisionColumn} FROM core.datasets WHERE tenant_id = $1 AND id = $2 ${lock ? 'FOR UPDATE' : ''}
  `, [tenantId, id])
  return versioned('dataset', record, readDataset)
}
