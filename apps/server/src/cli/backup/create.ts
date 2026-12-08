import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, open, rename, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { v } from '@oxog/vld'
import { kernelVersion, tenantIdSchema, WfError } from '@wrongform/kernel'
import type { DatabasePool } from '@wrongform/kernel'

const count = v.string().regex(/^(0|[1-9][0-9]*)$/u)
const sha256 = v.string().regex(/^[0-9a-f]{64}$/u)
const fileId = v.string().regex(/^fil_[0-9A-HJKMNP-TV-Z]{26}$/u)
const snapshotInfo = v.strictObject({
  snapshot: v.string().regex(/^[0-9A-Fa-f]+-[0-9A-Fa-f]+-[0-9]+$/u),
  postgresVersion: v.string(),
  createdAt: v.date(),
})
const counts = v.strictObject({ tenants: count, forms: count, submissions: count, files: count, auditEntries: count })
const ledger = v.array(v.strictObject({ owner: v.string(), name: v.string(), checksum: sha256 }))
const files = v.array(v.strictObject({
  id: fileId, tenantId: tenantIdSchema, adapter: v.string(), storageKey: v.string(), size: count,
  sha256: sha256.nullable(), status: v.enum(['uploading', 'quarantined', 'clean', 'rejected']),
}))

export const backupDumpName = 'database.dump'
export const backupManifestName = 'manifest.jsonl'

const runFile = promisify(execFile)

function postgresEnvironment(connection: string): NodeJS.ProcessEnv {
  const url = new URL(connection)
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('PG')))
  const params = [
    ['PGHOST', url.hostname.replace(/^\[|\]$/gu, '')],
    ['PGPORT', url.port],
    ['PGDATABASE', decodeURIComponent(url.pathname.slice(1))],
    ['PGUSER', decodeURIComponent(url.username)],
    ['PGPASSWORD', url.searchParams.get('password') ?? decodeURIComponent(url.password)],
    ['PGSSLMODE', url.searchParams.get('sslmode')],
    ['PGSSLROOTCERT', url.searchParams.get('sslrootcert')],
    ['PGSSLCERT', url.searchParams.get('sslcert')],
    ['PGSSLKEY', url.searchParams.get('sslkey')],
    ['PGCONNECT_TIMEOUT', url.searchParams.get('connect_timeout')],
  ] as const
  for (const [key, value] of params) if (value) env[key] = value
  env.PGAPPNAME = 'wrongform-backup'
  return env
}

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

async function hashDump(dumpPath: string) {
  const file = await open(dumpPath, 'r')
  try {
    const { bytesRead, buffer } = await file.read({ length: 5, position: 0 })
    if (bytesRead !== 5 || buffer.toString('ascii', 0, 5) !== 'PGDMP') {
      throw new WfError('backup.dump_invalid', 'The PostgreSQL dump has an invalid archive header')
    }
  } finally { await file.close() }
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(dumpPath)) hash.update(chunk)
  return hash.digest('hex')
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
      const migrations = ledger.parse(await tx.query('SELECT owner, name, checksum FROM core.schema_migrations ORDER BY owner, name'))
      const dumpPath = join(directory, backupDumpName)
      const target = await open(dumpPath, 'wx', 0o600)
      await target.close()
      await dump(connection, snapshot, dumpPath)
      const archive = { name: backupDumpName, sha256: await hashDump(dumpPath) }
      const totals = counts.parse(summary)
      const manifest = await open(manifestPath, 'wx', 0o600)
      try {
        await manifest.writeFile(JSON.stringify({ kind: 'backup', version: 1, kernelVersion, postgresVersion,
          createdAt: createdAt.toISOString(), archive, totals, migrations }) + '\n')
        let after: string | null = null
        for (;;) {
          const rows = files.parse(await tx.query(`
            SELECT id, tenant_id AS "tenantId", adapter, storage_key AS "storageKey", size::text AS size, sha256, status
            FROM core.files WHERE status <> 'deleted' AND ($1::text IS NULL OR id > $1) ORDER BY id LIMIT 500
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
