import type { SqlExecutor } from '@wrongform/kernel'
import { backupCounts, backupLedger } from './manifest.js'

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
