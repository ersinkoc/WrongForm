import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runMigrations } from '@wrongform/kernel'
import type { DatabasePool, PluginMigrationSource, SqlExecutor } from '@wrongform/kernel'
import { expect, test } from 'vitest'
import { postgresDriver } from './index.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')(
  'applies delegated DDL only to its plugin schema and rolls back cross-schema attempts',
  async () => {
    const directory = await mkdtemp(join(tmpdir(), 'wrongform-migration-db-test-'))
    const pool = postgresDriver({ url: 'postgres://wrongform:wrongform@127.0.0.1:5432/wrongform', max: 1 })
    const rollback = new Error('End the database test transaction')
    function rollbackPool(inspect?: (sql: SqlExecutor) => Promise<void>): DatabasePool {
      return {
        ...pool,
        transaction(run) {
          return pool.transaction(async sql => {
            await run(sql)
            await inspect?.(sql)
            throw rollback
          })
        },
      }
    }
    async function source(id: string, statement: string): Promise<PluginMigrationSource> {
      const packageDirectory = join(directory, id)
      const migrations = join(packageDirectory, 'migrations')
      await mkdir(migrations, { recursive: true })
      await writeFile(join(migrations, '0001_init.sql'), statement)
      return { packageDirectory, manifest: { id, version: '1.0.0', dependsOn: {} } }
    }
    try {
      const allowed = await source('migration-ok', 'CREATE TABLE example (id integer); INSERT INTO example VALUES (1)')
      await expect(runMigrations(rollbackPool(async sql => {
        expect((await sql.query('SELECT id FROM plugin_migration_ok.example'))[0]?.id).toBe(1)
        expect((await sql.query(
          "SELECT tableowner FROM pg_catalog.pg_tables WHERE schemaname = 'plugin_migration_ok'",
        ))[0]?.tableowner).toBe('wrongform_migrate_migration_ok')
        expect((await sql.query(
          "SELECT to_regprocedure('plugin_migration_ok.__wrongform_apply_migration(text)') IS NULL AS removed",
        ))[0]?.removed).toBe(true)
      }), { plugins: [allowed] })).rejects.toBe(rollback)

      for (const schema of ['core', 'plugin_migration_ok']) {
        const candidate = await source('migration-denied', `CREATE TABLE ${schema}.outside (id integer)`)
        const denied = { ...candidate, manifest: { ...candidate.manifest, dependsOn: { 'migration-ok': '*' } } }
        await expect(runMigrations(rollbackPool(), { plugins: [allowed, denied] })).rejects.toMatchObject({
          code: 'db.migration_failed', cause: { code: '42501' },
        })
        const [state] = await pool.query("SELECT to_regnamespace('plugin_migration_denied') IS NULL AS absent")
        expect(state?.absent).toBe(true)
      }
    } finally {
      try { await pool.close() } finally { await rm(directory, { recursive: true, force: true }) }
    }
  },
)
