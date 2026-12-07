import { copyFile, mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { newId, runCoreMigrations } from '@wrongform/kernel'
import { expect, test } from 'vitest'
import { identityDatabase } from './identity-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const migration = '0080_ai_cost_counters.sql'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('upgrades existing AI costs and updates the scoped monthly ledger atomically', async () => {
  const previous = await mkdtemp(join(tmpdir(), 'wrongform-before-cost-counter-'))
  try {
    const source = new URL('../../kernel/migrations/', import.meta.url)
    const baseline = (await readdir(source)).filter(file => /^00[0-7][0-9]_.*\.sql$/u.test(file))
    await Promise.all(baseline.map(file => copyFile(new URL(file, source), join(previous, file))))
    await withTestDatabase(async ({ pool }) => {
      await runCoreMigrations(pool, previous)
      const tenantId = newId('tnt')
      const other = newId('tnt')
      const ready = newId('aiu')
      const pending = newId('aiu')
      const archived = newId('aiu')
      const otherReceipt = newId('aiu')
      await pool.query(`INSERT INTO core.plans (id, name, limits) VALUES ('costs', 'AI costs', '{}')`)
      await pool.query(`INSERT INTO core.tenants (id, name, slug, status, plan_id) VALUES
        ($1,'Primary team','primary-cost','active','costs'), ($2,'Other team','other-cost','active','costs')`, [tenantId, other])
      await pool.query(`INSERT INTO core.usage_counters (tenant_id, period, metric, value) VALUES ($1,'2026-01','ai_tokens',999)`, [tenantId])
      await pool.query(`INSERT INTO core.ai_usage (
        id, tenant_id, feature, provider, model, request_id, period, reserved_input_tokens, reserved_output_tokens, status, priced, cost_micros
      ) VALUES
        ($1,$5,'builder.chat','fixture-ai/chat','forms','early','2026-01',21,10,'completed',true,19),
        ($2,$5,'builder.chat','fixture-ai/chat','forms','pending','2026-01',21,10,'reserved',false,0),
        ($3,$5,'builder.chat','fixture-ai/chat','forms','unknown','2026-02',21,10,'failed',false,0),
        ($4,$6,'builder.chat','fixture-ai/chat','forms','other','2026-01',21,10,'cancelled',true,93)
      `, [ready, pending, archived, otherReceipt, tenantId, other])
      const { applied } = await runCoreMigrations(pool)
      expect(applied[0]).toBe(migration)
      const database = identityDatabase(pool)
      const read = (scope: string) => database.withTenant(scope, tx => tx.query(`SELECT period, metric, value::text
        FROM core.usage_counters WHERE tenant_id = $1 ORDER BY period, metric`, [scope]))
      const primary = (value: string) => [
        { period: '2026-01', metric: 'ai_cost_micros', value }, { period: '2026-01', metric: 'ai_tokens', value: '999' },
      ]
      expect(await read(tenantId)).toEqual(primary('19'))
      expect(await read(other)).toEqual([{ period: '2026-01', metric: 'ai_cost_micros', value: '93' }])

      // A deployed worker can apply its usual settlement statement during an upgrade.
      const settle = () => database.withTenant(tenantId, tx => tx.query(`UPDATE core.ai_usage
        SET status = 'completed', input_tokens = 20, output_tokens = 7, usage_reported = true, priced = true, cost_micros = 118
        WHERE tenant_id = $1 AND id = $2 AND status = 'reserved'`, [tenantId, pending]))
      await Promise.all([settle(), settle()])
      expect(await read(tenantId)).toEqual(primary('137'))
      const adjust = (scope: string, id: string, cost: number) => database.withTenant(scope, tx => tx.query(
        'UPDATE core.ai_usage SET cost_micros = $3 WHERE tenant_id = $1 AND id = $2', [tenantId, id, cost],
      ))
      await adjust(other, pending, 1)
      expect(await read(tenantId)).toEqual(primary('137'))
      await adjust(tenantId, pending, 69)
      expect(await read(tenantId)).toEqual(primary('88'))
      expect((await runCoreMigrations(pool)).applied).toEqual([])
      expect(await read(tenantId)).toEqual(primary('88'))
    })
  } finally { await rm(previous, { recursive: true, force: true }) }
}, 35_000)
