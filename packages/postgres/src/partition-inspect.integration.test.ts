import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runCoreMigrations } from '@wrongform/kernel'
import { inspectPartitionTargets } from '@wrongform/server'
import { expect, test } from 'vitest'
import { runInstallationCli } from './installation-cli-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('reports existing partition targets and constraints through the installation CLI', async () => {
  await withTestDatabase(async ({ pool, url }) => {
    await runCoreMigrations(pool)
    const directory = await mkdtemp(join(tmpdir(), 'wf-partition-inventory-'))
    try {
      const file = join(directory, 'connection')
      await writeFile(file, url, { mode: 0o600 })
      const result = await runInstallationCli(['partitions', 'inspect', '--database-url-file', file])
      expect(result.code, result.stderr).toBe(0)
      const json: unknown = JSON.parse(result.stdout)
      expect(json).toEqual(await inspectPartitionTargets(pool))
      expect(json).toMatchObject({
        tables: [
          { table: 'submissions', timeColumn: 'created_at', timeColumnPresent: true, state: 'ordinary',
            incomingForeignKeys: expect.arrayContaining([expect.objectContaining({ table: 'submission_events' })]),
            uniqueIndexes: expect.arrayContaining([expect.objectContaining({ primary: true, includesTimeColumn: false, valid: true })]) },
          { table: 'submission_events', timeColumn: 'created_at', timeColumnPresent: true, state: 'ordinary' },
          { table: 'audit_log', timeColumn: 'occurred_at', timeColumnPresent: true, state: 'ordinary' },
          { table: 'outbox', timeColumn: 'occurred_at', timeColumnPresent: true, state: 'ordinary' },
          { table: 'webhook_deliveries', timeColumn: 'created_at', timeColumnPresent: true, state: 'ordinary' },
        ],
      })
    } finally { await rm(directory, { recursive: true, force: true }) }
  })
})

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('reports an existing range key and a missing table from a read-only transaction', async () => {
  await withTestDatabase(async ({ pool }) => {
    await pool.query('CREATE SCHEMA core')
    await pool.query('CREATE TABLE core.submissions (id text, created_at timestamptz, PRIMARY KEY (id, created_at)) PARTITION BY RANGE (created_at)')
    const result = await inspectPartitionTargets({
      query: (sql, params) => pool.query(sql, params), close: () => pool.close(),
      transaction: run => pool.transaction(async tx => {
        const value = await run(tx)
        expect(await tx.query('SHOW transaction_read_only')).toEqual([{ transaction_read_only: 'on' }])
        return value
      }),
    })
    expect(result.tables[0]).toMatchObject({ table: 'submissions', state: 'partitioned', partitionKey: 'RANGE (created_at)',
      uniqueIndexes: [{ primary: true, includesTimeColumn: true, valid: true }] })
    expect(result.tables[1]).toMatchObject({ table: 'submission_events', state: 'missing', timeColumnPresent: false,
      uniqueIndexes: [], incomingForeignKeys: [], bytes: null })
  })
})
