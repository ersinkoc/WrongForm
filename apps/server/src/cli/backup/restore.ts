import { execFile } from 'node:child_process'
import { constants } from 'node:fs'
import { copyFile, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { WfError } from '@wrongform/kernel'
import type { DatabasePool } from '@wrongform/kernel'
import { assertBackupFile, backupDumpName, backupManifestName, hashBackupDump, readBackupManifest } from './manifest.js'
import { postgresEnvironment } from './postgres.js'

const runFile = promisify(execFile)

async function restorePostgres(connection: string, archive: string) {
  const database = new URL(connection).pathname.slice(1)
  try {
    await runFile('pg_restore', ['--exit-on-error', '--single-transaction', '--no-password', '--dbname', 'postgresql:///' + database, archive], {
      env: postgresEnvironment(connection), windowsHide: true,
    })
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      throw new WfError('backup.restore_program_missing', 'The PostgreSQL pg_restore executable is unavailable')
    }
    throw new WfError('backup.restore_failed', 'The PostgreSQL archive could not be restored')
  }
}

interface VerifiedArchive {
  readonly directory: string
  readonly path: string
  readonly manifest: Awaited<ReturnType<typeof readBackupManifest>>
}

export async function withVerifiedBackup<Value>(input: string, run: (backup: VerifiedArchive) => Promise<Value>): Promise<Value> {
  const directory = resolve(input)
  const manifestPath = join(directory, backupManifestName)
  const archivePath = join(directory, backupDumpName)
  await Promise.all([assertBackupFile(manifestPath), assertBackupFile(archivePath)])
  const manifest = await readBackupManifest(manifestPath)
  const workingDirectory = await mkdtemp(join(tmpdir(), 'wrongform-backup-restore-'))
  const verifiedArchive = join(workingDirectory, backupDumpName)
  try {
    await copyFile(archivePath, verifiedArchive, constants.COPYFILE_EXCL)
    if (await hashBackupDump(verifiedArchive) !== manifest.archive.sha256) {
      throw new WfError('backup.dump_checksum', 'The PostgreSQL archive checksum does not match the manifest')
    }
    return await run({ directory, path: verifiedArchive, manifest })
  } finally { await rm(workingDirectory, { recursive: true, force: true }) }
}

export async function restoreVerifiedBackup(pool: DatabasePool, connection: string, backup: VerifiedArchive) {
  await pool.transaction(async tx => {
    const [lock] = await tx.query("SELECT pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended('wrongform:backup-restore', 0)) AS acquired")
    if (lock?.acquired !== true) throw new WfError('backup.restore_busy', 'Another WrongForm restore is running on the target database')
    const [target] = await tx.query(`
      SELECT NOT (
        EXISTS (SELECT 1 FROM pg_catalog.pg_namespace WHERE nspname NOT IN ('pg_catalog', 'information_schema', 'public') AND nspname !~ '^pg_')
        OR EXISTS (SELECT 1 FROM pg_catalog.pg_depend WHERE refclassid = 'pg_catalog.pg_namespace'::pg_catalog.regclass
          AND refobjid = (SELECT oid FROM pg_catalog.pg_namespace WHERE nspname = 'public'))
        OR EXISTS (SELECT 1 FROM pg_catalog.pg_extension WHERE extname <> 'plpgsql')
        OR EXISTS (SELECT 1 FROM pg_catalog.pg_event_trigger)
        OR EXISTS (SELECT 1 FROM pg_catalog.pg_foreign_server)
        OR EXISTS (SELECT 1 FROM pg_catalog.pg_publication)
        OR EXISTS (SELECT 1 FROM pg_catalog.pg_largeobject_metadata)
      ) AS empty
    `)
    if (target?.empty !== true) throw new WfError('backup.target_not_empty', 'Choose an empty PostgreSQL database for the restore')
    await restorePostgres(connection, backup.path)
  })
  return { directory: backup.directory, archive: backup.manifest.archive, totals: backup.manifest.totals }
}

export function restoreBackup(pool: DatabasePool, connection: string, input: string) {
  return withVerifiedBackup(input, backup => restoreVerifiedBackup(pool, connection, backup))
}
