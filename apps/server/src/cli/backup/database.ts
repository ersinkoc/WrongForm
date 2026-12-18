import { v } from '@oxog/vld'
import type { SqlExecutor } from '@wrongform/kernel'
import { backupCounts, backupLedger, backupObject } from './manifest.js'

const objectPageSize = 500
const backupObjects = v.array(backupObject)

export async function* readBackupObjectPages(tx: SqlExecutor) {
  let after: string | null = null
  for (;;) {
    const rows = backupObjects.parse(await tx.query(`
      SELECT id, tenant_id AS "tenantId", adapter, storage_key AS "storageKey", size::text AS size, sha256, status
      FROM core.files WHERE status <> 'deleted' AND ($1::text IS NULL OR id COLLATE "C" > $1)
      ORDER BY id COLLATE "C" LIMIT $2
    `, [after, objectPageSize]))
    const last = rows.at(-1)
    if (!last) return
    yield rows
    if (rows.length < objectPageSize) return
    after = last.id
  }
}

export async function readBackupCounts(tx: SqlExecutor) {
  const [summary] = await tx.query(`
    SELECT (SELECT count(*)::text FROM core.tenants) AS tenants, (SELECT count(*)::text FROM core.forms) AS forms,
      (SELECT count(*)::text FROM core.submissions) AS submissions, (SELECT count(*)::text FROM core.files WHERE status <> 'deleted') AS files,
      (SELECT count(*)::text FROM core.audit_chain) AS "auditEntries"
  `)
  return backupCounts.parse(summary)
}

export async function readBackupLedger(tx: SqlExecutor) {
  return backupLedger.parse(await tx.query('SELECT owner, name, checksum FROM core.schema_migrations ORDER BY owner, name'))
}
