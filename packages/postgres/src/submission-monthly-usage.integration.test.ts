import { copyFile, mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { emptySchema, newId, runCoreMigrations } from '@wrongform/kernel'
import type { SqlExecutor } from '@wrongform/kernel'
import { expect, test } from 'vitest'
import { seedRealtimeFormRows } from './draft-realtime-test-fixture.js'
import { identityDatabase } from './identity-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const migration = '0192_monthly_submission_usage.sql'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('backfills and atomically counts submissions in their UTC month', async () => {
  const baseline = await mkdtemp(join(tmpdir(), 'wrongform-before-monthly-submissions-'))
  try {
    const installed = new URL('../../kernel/migrations/', import.meta.url)
    const earlier = (await readdir(installed)).filter(name => /^\d{4}_.+\.sql$/u.test(name) && name < migration)
    await Promise.all(earlier.map(name => copyFile(new URL(name, installed), join(baseline, name))))
    await withTestDatabase(async ({ pool }) => {
      await runCoreMigrations(pool, baseline)
      const { tenantId, formId } = await seedRealtimeFormRows(pool)
      const versionId = newId('fv')
      await pool.query(`INSERT INTO core.form_versions
        (id, tenant_id, form_id, version, schema, schema_hash, plugin_lock, draft_rev, published_by)
        VALUES ($1,$2,$3,1,$4,'fixture','{}',0,'fixture')`, [versionId, tenantId, formId, emptySchema('en')])
      const now = new Date()
      const thisMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))
      const nextMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1))
      const justBefore = (date: Date) => new Date(date.getTime() - 1)
      const dateKey = (date: Date) => date.toISOString().slice(0, 7)
      async function insert(tx: SqlExecutor, number: number, createdAt: Date) {
        const id = newId('sub')
        await tx.query(`INSERT INTO core.submissions
          (id, tenant_id, form_id, form_version_id, number, "values", meta, created_at)
          VALUES ($1,$2,$3,$4,$5,'{}','{}',$6)`, [id, tenantId, formId, versionId, number, createdAt])
        return id
      }
      const earlierResponse = await insert(pool, 1, thisMonth)
      await insert(pool, 2, justBefore(thisMonth))
      await copyFile(new URL(migration, installed), join(baseline, migration))
      const { applied } = await runCoreMigrations(pool, baseline)
      expect(applied).toEqual([migration])

      const database = identityDatabase(pool)
      const read = (scope = tenantId) => database.withTenant(scope, tx => tx.query(`
        SELECT period, accepted_count::int AS count FROM core.submission_monthly_usage ORDER BY period`))
      expect(await read()).toEqual([{ period: dateKey(thisMonth), count: 1 }])
      expect(await read(newId('tnt'))).toEqual([])
      await expect(database.withTenant(tenantId, tx => tx.query(`
        UPDATE core.submission_monthly_usage SET accepted_count = 0 WHERE tenant_id = $1`, [tenantId])))
        .rejects.toMatchObject({ code: '42501' })
      await expect(database.withTenant(tenantId, async tx => {
        await insert(tx, 3, justBefore(nextMonth))
        throw new Error('Abort submission')
      })).rejects.toThrow('Abort submission')
      expect(await read()).toEqual([{ period: dateKey(thisMonth), count: 1 }])

      await database.withTenant(tenantId, tx => insert(tx, 3, justBefore(nextMonth)))
      await database.withTenant(tenantId, tx => insert(tx, 4, nextMonth))
      await pool.query('DELETE FROM core.submissions WHERE tenant_id = $1 AND id = $2', [tenantId, earlierResponse])
      expect(await read()).toEqual([{ period: dateKey(thisMonth), count: 2 }, { period: dateKey(nextMonth), count: 1 }])
    })
  } finally { await rm(baseline, { recursive: true, force: true }) }
}, 35_000)
