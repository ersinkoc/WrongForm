import { createHash } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, test } from 'vitest'
import { runCoreMigrations } from './migrate.js'
import type { DatabasePool, SqlExecutor } from './pools.js'

const paths: string[] = []

async function migrationDirectory(files: Readonly<Record<string, string>>) {
  const path = await mkdtemp(join(tmpdir(), 'wrongform-migrations-'))
  paths.push(path)
  await Promise.all(Object.entries(files).map(([name, sql]) => writeFile(join(path, name), sql)))
  return path
}

function fixture() {
  let hasLedger = false
  let ledger = new Map<string, string>()
  const commands: string[] = []
  const pool: DatabasePool = {
    async query() { throw new Error('Expected a transaction') },
    async close() {},
    async transaction(run) {
      let present = hasLedger
      const pendingLedger = new Map(ledger)
      const sql: SqlExecutor = {
        async query(statement, values = []) {
          commands.push(statement)
          if (statement.includes('to_regclass')) return [{ present }]
          if (statement.startsWith('SELECT name, checksum')) {
            return [...pendingLedger].map(([name, checksum]) => ({ name, checksum }))
          }
          if (statement.startsWith('INSERT INTO core.schema_migrations')) {
            const [, name, checksum] = values
            if (typeof name !== 'string' || typeof checksum !== 'string' || !present) throw new Error('Invalid migration ledger write')
            pendingLedger.set(name, checksum)
          }
          if (statement.includes('CREATE TABLE core.schema_migrations')) present = true
          if (statement === 'broken sql') throw new Error('Invalid SQL')
          return []
        },
      }
      const result = await run(sql)
      ledger = pendingLedger
      hasLedger = present
      return result
    },
  }
  return { pool, commands, getLedger: () => ledger }
}

afterEach(async () => {
  await Promise.all(paths.splice(0).map(path => rm(path, { recursive: true, force: true })))
})

test('uses the installed core baseline and records exact file checksums', async () => {
  const { pool, commands, getLedger } = fixture()
  await expect(runCoreMigrations(pool)).resolves.toEqual({ applied: ['0001_core.sql'], skipped: [] })
  expect(commands[0]).toMatch(/ISOLATION LEVEL READ COMMITTED/)
  expect(commands[1]).toMatch(/pg_advisory_xact_lock/)
  const baseline = commands.find(statement => statement.includes('CREATE TABLE core.schema_migrations'))
  expect(getLedger().get('0001_core.sql')).toBe(createHash('sha256').update(baseline ?? '').digest('hex'))
  await expect(runCoreMigrations(pool)).resolves.toEqual({ applied: [], skipped: ['0001_core.sql'] })
})

test('sorts files and rejects changes to a migration already recorded in the ledger', async () => {
  const { pool, commands } = fixture()
  const path = await migrationDirectory({
    '0003_third.sql': 'SELECT 3', '0001_core.sql': 'CREATE TABLE core.schema_migrations (id text)',
    'README.md': 'Instructions', '0002_second.sql': 'SELECT 2',
  })
  await expect(runCoreMigrations(pool, path)).resolves.toEqual({
    applied: ['0001_core.sql', '0002_second.sql', '0003_third.sql'], skipped: [],
  })
  expect(commands.indexOf('SELECT 2')).toBeLessThan(commands.indexOf('SELECT 3'))
  await writeFile(join(path, '0002_second.sql'), 'SELECT 22')
  await writeFile(join(path, '0004_fourth.sql'), 'SELECT 4')
  await expect(runCoreMigrations(pool, path)).rejects.toMatchObject({ code: 'db.migration_checksum_mismatch' })
  expect(commands).not.toContain('SELECT 4')
})

test('rejects malformed file names and missing baselines before opening a transaction', async () => {
  const { pool, commands } = fixture()
  await expect(runCoreMigrations(pool, await migrationDirectory({ 'custom.sql': 'SELECT 1' }))).rejects.toMatchObject({
    code: 'db.migration_name_invalid',
  })
  await expect(runCoreMigrations(pool, await migrationDirectory({ '0002_valid.sql': 'SELECT 2' }))).rejects.toMatchObject({
    code: 'db.migration_baseline_missing',
  })
  expect(commands).toEqual([])
})

test('preserves the SQL error and rolls the applied ledger back on failure', async () => {
  const { pool, getLedger } = fixture()
  const path = await migrationDirectory({
    '0001_core.sql': 'CREATE TABLE core.schema_migrations (id text)',
    '0002_invalid.sql': 'broken sql',
  })
  await expect(runCoreMigrations(pool, path)).rejects.toMatchObject({
    code: 'db.migration_failed', cause: expect.objectContaining({ message: 'Invalid SQL' }),
  })
  expect(getLedger().size).toBe(0)
})
