import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { emptySchema, newId, runCoreMigrations } from '@wrongform/kernel'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { runInstallationCli } from './installation-cli-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const historicalCount = 10_000_000
const seedBatch = 250_000

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1' && process.env.WRONGFORM_PARTITION_SCALE === '1')(
  'switches the ten-million-response table while applications keep committing responses and their events',
  { timeout: 5_400_000 }, async () => {
    await withTestDatabase(async ({ pool, url }) => {
      await runCoreMigrations(pool)
      const { database, tenantId, formId } = await seedRealtimeForm(pool, Buffer.alloc(32, 219))
      const versionId = newId('fv')
      await pool.query(`
        INSERT INTO core.form_versions (id, tenant_id, form_id, version, schema, schema_hash, plugin_lock, draft_rev, published_by)
        VALUES ($1,$2,$3,1,$4,'fixture','{}',0,'test')
      `, [versionId, tenantId, formId, emptySchema('en')])
      for (let first = 1; first <= historicalCount; first += seedBatch) {
        await pool.query(`
          INSERT INTO core.submissions (id, tenant_id, form_id, form_version_id, number, values, meta, created_at)
          SELECT 'sub_' || lpad(n::text,26,'0'), $1, $2, $3, n, '{}', '{}',
            TIMESTAMPTZ '2022-01-03T00:00:00Z' + (n % 3) * interval '1 month'
          FROM generate_series($4::integer, $5::integer) n
        `, [tenantId, formId, versionId, first, first + seedBatch - 1])
        const seeded = first + seedBatch - 1
        if (seeded % 1_000_000 === 0) process.stdout.write(`Seeded ${seeded} synthetic responses\n`)
      }
      await pool.query('ANALYZE core.submissions')
      await pool.query('ANALYZE core.submission_keys')
      const directory = await mkdtemp(join(tmpdir(), 'wf-submission-scale-'))
      const file = join(directory, 'connection')
      let stopped = false
      let failure: unknown
      let committed = 0
      let priorCommit: number | undefined
      let longestGap = 0
      const write = async () => {
        while (!stopped) {
          const id = newId('sub')
          await database.withTenant(tenantId, async tx => {
            await tx.query("SET LOCAL statement_timeout = '1900ms'")
            await tx.query(`
              INSERT INTO core.submissions (id, tenant_id, form_id, form_version_id, number, values, meta)
              VALUES ($1,$2,$3,$4,$5,'{}','{}')
            `, [id, tenantId, formId, versionId, historicalCount + committed + 1])
            await tx.query(`
              INSERT INTO core.submission_events (id, tenant_id, submission_id, type, actor)
              VALUES ($1,$2,$3,'fixture.live','{}')
            `, [newId('evt'), tenantId, id])
          })
          committed++
          const now = performance.now()
          if (priorCommit !== undefined) longestGap = Math.max(longestGap, now - priorCommit)
          priorCommit = now
          await delay(35)
        }
      }
      const run = async (name: string, ...args: string[]) => {
        const startedAt = performance.now()
        const result = await runInstallationCli(['partitions', name, '--database-url-file', file, ...args])
        expect(result.code, result.stderr).toBe(0)
        process.stdout.write(`${name} finished in ${Math.round(performance.now() - startedAt)} ms\n`)
        return JSON.parse(result.stdout) as unknown
      }
      let writer: Promise<void> | undefined
      try {
        await writeFile(file, url, { mode: 0o600 })
        writer = write().catch(error => { failure = error })
        await expect.poll(() => committed).toBeGreaterThan(0)
        expect(await run('prepare-submissions')).toMatchObject({ prepared: true })
        expect(await run('copy-submissions', '--limit', '500', '--all'))
          .toEqual({ copied: expect.any(Number), complete: true })
        expect(await run('validate-submission-references')).toEqual({ validated: 5, ready: true })
        const beforeCutover = committed
        expect(await run('cutover-submissions')).toEqual({ switched: true })
        expect(committed).toBeGreaterThan(beforeCutover)
        const afterCutover = committed
        await expect.poll(() => committed).toBeGreaterThan(afterCutover)
        stopped = true
        await writer
        expect(failure).toBeUndefined()
        process.stdout.write(`Recorded ${committed} live commits, longest interval ${Math.round(longestGap)} ms\n`)
        expect(longestGap).toBeLessThan(2_000)
        const total = String(historicalCount + committed)
        expect(await pool.query(`SELECT
          (SELECT count(*)::text FROM core.submissions WHERE tenant_id = $1) AS active,
          (SELECT count(*)::text FROM core.submissions_previous WHERE tenant_id = $1) AS previous,
          (SELECT count(*)::text FROM core.submission_keys WHERE tenant_id = $1) AS identities,
          (SELECT count(*)::text FROM core.submission_events WHERE tenant_id = $1) AS events`, [tenantId]))
          .toEqual([{ active: total, previous: total, identities: total, events: String(committed) }])
      } finally {
        stopped = true
        await writer
        await rm(directory, { recursive: true, force: true })
      }
    })
  },
)
