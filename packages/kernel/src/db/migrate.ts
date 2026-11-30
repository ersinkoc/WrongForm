import { createHash } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import { findPackageJSON } from 'node:module'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { v } from '@oxog/vld'
import { WfError } from '../errors.js'
import type { DatabasePool } from './pools.js'
import { scopedTransaction } from './tenant.js'

const MIGRATION_FILE = /^[0-9]{4}_[a-z][a-z0-9_-]*\.sql$/
const CORE_BASELINE = '0001_core.sql'
const LOCK_NAMESPACE = 0x57464d47
const ledgerPresence = v.strictObject({ present: v.boolean() })
const ledgerEntries = v.array(v.strictObject({
  name: v.string(),
  checksum: v.string(),
}))

interface MigrationFile {
  readonly name: string
  readonly checksum: string
  readonly sql: string
}

export interface CoreMigrationResult {
  readonly applied: readonly string[]
  readonly skipped: readonly string[]
}

function installedMigrationDirectory(): string {
  const packageFile = findPackageJSON('@wrongform/kernel', import.meta.url)
  if (!packageFile) throw new WfError('db.migration_baseline_missing', 'The kernel migration directory is missing')
  return resolve(dirname(packageFile), 'migrations')
}

async function readMigrations(directory: string): Promise<readonly MigrationFile[]> {
  const entries = await readdir(directory, { withFileTypes: true })
  const files = entries.filter(entry => entry.name.endsWith('.sql'))
  for (const entry of files) {
    if (!entry.isFile() || !MIGRATION_FILE.test(entry.name)) {
      throw new WfError('db.migration_name_invalid', `Invalid migration file: ${entry.name}`)
    }
  }
  const names = files.map(file => file.name).sort()
  if (names[0] !== CORE_BASELINE) {
    throw new WfError('db.migration_baseline_missing', `Missing core baseline ${CORE_BASELINE}`)
  }
  return Promise.all(names.map(async name => {
    const bytes = await readFile(resolve(directory, name))
    return {
      name,
      checksum: createHash('sha256').update(bytes).digest('hex'),
      sql: new TextDecoder('utf-8', { fatal: true }).decode(bytes),
    }
  }))
}

export async function runCoreMigrations(
  installationPool: DatabasePool,
  directory: string | URL = installedMigrationDirectory(),
): Promise<CoreMigrationResult> {
  const migrations = await readMigrations(typeof directory === 'string' ? directory : fileURLToPath(directory))
  return scopedTransaction(installationPool, async sql => {
    await sql.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED')
    await sql.query('SELECT pg_catalog.pg_advisory_xact_lock($1::integer, $2::integer)', [LOCK_NAMESPACE, 1])
    const [ledger] = await sql.query("SELECT to_regclass('core.schema_migrations') IS NOT NULL AS present")
    const { present } = ledgerPresence.parse(ledger)
    const recorded = new Map<string, string>()
    if (present) {
      const applied: readonly { readonly name: string; readonly checksum: string }[] = ledgerEntries.parse(
        await sql.query('SELECT name, checksum FROM core.schema_migrations WHERE owner = $1', ['core']),
      )
      for (const entry of applied) recorded.set(entry.name, entry.checksum)
    }

    const applied: string[] = []
    const skipped: string[] = []
    const pending: MigrationFile[] = []
    for (const migration of migrations) {
      const checksum = recorded.get(migration.name)
      if (checksum === undefined) pending.push(migration)
      else if (checksum === migration.checksum) skipped.push(migration.name)
      else {
        throw new WfError('db.migration_checksum_mismatch', `Core migration ${migration.name} differs from its recorded checksum`)
      }
    }
    for (const migration of pending) {
      try {
        await sql.query(migration.sql)
        await sql.query('INSERT INTO core.schema_migrations (owner, name, checksum) VALUES ($1, $2, $3)', [
          'core', migration.name, migration.checksum,
        ])
      } catch (error) {
        throw new WfError('db.migration_failed', `Core migration ${migration.name} failed`, undefined, error)
      }
      applied.push(migration.name)
    }
    return { applied, skipped }
  })
}
