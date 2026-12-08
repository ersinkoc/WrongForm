import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { emptySchema, newId, runCoreMigrations } from '@wrongform/kernel'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { runInstallationCli } from './installation-cli-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const submissionCount = 10_000_000
const seedBatch = 500_000
const eventCount = 10_000

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1' && process.env.WRONGFORM_PARTITION_SCALE === '1')(
  'switches the submission event table under continuous application writes on a ten-million-response database',
  { timeout: 1_800_000 }, async () => {
    await withTestDatabase(async ({ pool, url }) => {
      await runCoreMigrations(pool)
      const { database, tenantId, formId } = await seedRealtimeForm(pool, Buffer.alloc(32, 219))
      const versionId = newId('fv')
      await pool.query(`
        INSERT INTO core.form_versions (id, tenant_id, form_id, version, schema, schema_hash, plugin_lock, draft_rev, published_by)
        VALUES ($1, $2, $3, 1, $4::jsonb, 'fixture', '{}', 0, 'test')
      `, [versionId, tenantId, formId, emptySchema('en')])
      for (let first = 1; first <= submissionCount; first += seedBatch) {
        await pool.query(`
          INSERT INTO core.submissions (id, tenant_id, form_id, form_version_id, number, values, meta)
          SELECT 'sub_' || lpad(n::text, 26, '0'), $1, $2, $3, n, '{}', '{}'
          FROM generate_series($4::integer, $5::integer) n
        `, [tenantId, formId, versionId, first, first + seedBatch - 1])
      }
      expect(await pool.query('SELECT count(*)::text AS count FROM core.submissions WHERE tenant_id = $1', [tenantId]))
        .toEqual([{ count: String(submissionCount) }])
      await pool.query(`
        INSERT INTO core.submission_events (id, tenant_id, submission_id, type, actor, created_at)
        SELECT 'evt_' || lpad(n::text, 26, '0'), $1, 'sub_' || lpad((n * 1000)::text, 26, '0'),
          'fixture.historical', '{}', TIMESTAMPTZ '2022-01-03T00:00:00Z' + (n % 3) * interval '1 month'
        FROM generate_series(1, $2::integer) n
      `, [tenantId, eventCount])
      await pool.query('ANALYZE core.submissions')
      const directory = await mkdtemp(join(tmpdir(), 'wf-partition-scale-'))
      const file = join(directory, 'connection')
      let stopped = false
      let failure: unknown
      const commits: number[] = []
      const write = async () => {
        while (!stopped) {
          await database.withTenant(tenantId, async tx => {
            await tx.query("SET LOCAL statement_timeout = '1900ms'")
            await tx.query(`
              INSERT INTO core.submission_events (id, tenant_id, submission_id, type, actor)
              VALUES ($1, $2, 'sub_00000000000000000000000001', 'fixture.live', '{}')
            `, [newId('evt'), tenantId])
          })
          commits.push(performance.now())
          await delay(35)
        }
      }
      const command = (...options: string[]) => runInstallationCli(['partitions', ...options, '--database-url-file', file])
      const run = async (...options: string[]) => {
        const result = await command(...options)
        expect(result.code, result.stderr).toBe(0)
        return JSON.parse(result.stdout)
      }
      let writer: Promise<void> | undefined
      try {
        await writeFile(file, url, { mode: 0o600 })
        writer = write().catch(error => { failure = error })
        await expect.poll(() => commits.length).toBeGreaterThan(0)
        expect(await run('prepare-submission-events')).toMatchObject({ prepared: true })
        let complete = false
        for (let batch = 0; batch <= Math.ceil(eventCount / 500) + 10 && !complete; batch++) {
          complete = (await run('copy-submission-events', '--limit', '500')).complete === true
        }
        expect(complete).toBe(true)
        expect(await run('verify-submission-events')).toMatchObject({ ready: true })
        expect(await run('validate-submission-event-reference')).toMatchObject({ validated: true })
        const beforeCutover = commits.length
        expect(await run('cutover-submission-events')).toEqual({ switched: true })
        expect(commits.length).toBeGreaterThan(beforeCutover)
        const afterCutover = commits.length
        await expect.poll(() => commits.length).toBeGreaterThan(afterCutover)
        stopped = true
        await writer
        expect(failure).toBeUndefined()
        const longestGap = Math.max(...commits.slice(1).map((time, index) => time - (commits[index] ?? time)))
        expect(longestGap).toBeLessThan(2_000)
        expect(await pool.query(`
          SELECT count(*) FILTER (WHERE a.id IS NULL OR b.id IS NULL OR
            (a.tenant_id, a.submission_id, a.type, a.actor, a.data, a.created_at)
              IS DISTINCT FROM (b.tenant_id, b.submission_id, b.type, b.actor, b.data, b.created_at))::integer AS differences,
            count(*) FILTER (WHERE a.type = 'fixture.historical')::integer AS historical,
            count(*) FILTER (WHERE a.type = 'fixture.live')::integer AS live
          FROM core.submission_events a FULL JOIN core.submission_events_previous b USING (id)
        `)).toEqual([{ differences: 0, historical: eventCount, live: commits.length }])
      } finally {
        stopped = true
        await writer
        await rm(directory, { recursive: true, force: true })
      }
    })
  },
)
