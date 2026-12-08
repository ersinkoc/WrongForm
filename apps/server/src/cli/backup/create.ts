import { execFile } from 'node:child_process'
import { mkdir, open, rename, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { v } from '@oxog/vld'
import { kernelVersion, WfError } from '@wrongform/kernel'
import type { DatabasePool } from '@wrongform/kernel'
import { backupCounts, backupDumpName, backupLedger, backupManifestName, backupObject, hashBackupDump } from './manifest.js'
import { postgresEnvironment } from './postgres.js'
const snapshotInfo = v.strictObject({
  snapshot: v.string().regex(/^[0-9A-Fa-f]+-[0-9A-Fa-f]+-[0-9]+$/u),
  postgresVersion: v.string(),
  createdAt: v.date(),
})
const files = v.array(backupObject)

const runFile = promisify(execFile)

export async function dumpPostgres(connection: string, snapshot: string, destination: string) {
  try {
    await runFile('pg_dump', ['--format=custom', '--no-password', '--snapshot', snapshot, '--file', destination], {
      env: postgresEnvironment(connection), windowsHide: true,
    })
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      throw new WfError('backup.dump_program_missing', 'The PostgreSQL pg_dump executable is unavailable')
    }
    throw new WfError('backup.dump_failed', 'The PostgreSQL dump could not be created')
  }
}

export async function createBackup(pool: DatabasePool, connection: string, output: string, dump = dumpPostgres) {
  const directory = resolve(output)
  await mkdir(directory, { mode: 0o700 }).catch(() => { throw new WfError('backup.output_unavailable', 'Choose a new backup directory') })
  const manifestPath = join(directory, 'manifest.partial')
  try {
    const backup = await pool.transaction(async tx => {
      await tx.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY')
      const [raw] = await tx.query(`
        SELECT pg_export_snapshot() AS snapshot, current_setting('server_version') AS "postgresVersion", transaction_timestamp() AS "createdAt"
      `)
      const { snapshot, postgresVersion, createdAt } = snapshotInfo.parse(raw)
      const [summary] = await tx.query(`
        SELECT (SELECT count(*)::text FROM core.tenants) AS tenants, (SELECT count(*)::text FROM core.forms) AS forms,
          (SELECT count(*)::text FROM core.submissions) AS submissions, (SELECT count(*)::text FROM core.files WHERE status <> 'deleted') AS files,
          (SELECT count(*)::text FROM core.audit_chain) AS "auditEntries"
      `)
      const migrations = backupLedger.parse(await tx.query('SELECT owner, name, checksum FROM core.schema_migrations ORDER BY owner, name'))
      const dumpPath = join(directory, backupDumpName)
      const target = await open(dumpPath, 'wx', 0o600)
      await target.close()
      await dump(connection, snapshot, dumpPath)
      const archive = { name: backupDumpName, sha256: await hashBackupDump(dumpPath) }
      const totals = backupCounts.parse(summary)
      const manifest = await open(manifestPath, 'wx', 0o600)
      try {
        await manifest.writeFile(JSON.stringify({ kind: 'backup', version: 1, kernelVersion, postgresVersion,
          createdAt: createdAt.toISOString(), archive, totals, migrations }) + '\n')
        let after: string | null = null
        for (;;) {
          const rows = files.parse(await tx.query(`
            SELECT id, tenant_id AS "tenantId", adapter, storage_key AS "storageKey", size::text AS size, sha256, status
            FROM core.files WHERE status <> 'deleted' AND ($1::text IS NULL OR id COLLATE "C" > $1) ORDER BY id COLLATE "C" LIMIT 500
          `, [after]))
          if (!rows.length) break
          await manifest.writeFile(rows.map(row => JSON.stringify({ kind: 'object', ...row }) + '\n').join(''))
          after = rows.at(-1)?.id ?? null
          if (!after) break
        }
        await manifest.sync()
      } finally { await manifest.close() }
      return { directory, archive, totals }
    })
    await rename(manifestPath, join(directory, backupManifestName))
    return backup
  } catch (error) {
    await rm(directory, { recursive: true, force: true })
    throw error
  }
}
