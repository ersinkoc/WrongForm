import { createRateLimiter, runCoreMigrations } from '@wrongform/kernel'
import type { DatabasePool, DatabasePools } from '@wrongform/kernel'
import { expect, test } from 'vitest'
import { postgresDriver } from './index.js'
import { withTestDatabase } from './test-database.js'

const databaseTests = process.env.WRONGFORM_DATABASE_TESTS === '1'
const secret = new Uint8Array(32).fill(7)

function platform(pool: DatabasePool): Pick<DatabasePools, 'withPlatform'> {
  return {
    withPlatform(_operation, run) {
      return pool.transaction(async sql => {
        await sql.query('SET LOCAL ROLE wrongform_platform')
        return run(sql)
      })
    },
  }
}

test.runIf(databaseTests)('concurrent requests using different pools share a single sliding-window limit', async () => {
  await withTestDatabase(async ({ pool, url }) => {
    await runCoreMigrations(pool)
    const secondPool = postgresDriver({ url, max: 5 })
    try {
      const first = createRateLimiter(platform(pool), { secret })
      const second = createRateLimiter(platform(secondPool), { secret })
      const rule = { namespace: 'api', subject: 'key_fixture', windowMs: 60_000, limit: 3 } as const
      const results = await Promise.all(Array.from({ length: 16 }, (_, index) => (index % 2 ? second : first).consume(rule)))
      expect(results.filter(result => result.allowed).map(result => result.remaining).sort()).toEqual([0, 1, 2])
      expect(results.filter(result => !result.allowed)).toHaveLength(13)
      expect(await pool.query('SELECT sum(count)::integer AS total FROM core.rate_limit_buckets')).toEqual([{ total: 3 }])
      expect(await second.consume({ ...rule, subject: 'other_key' })).toMatchObject({ allowed: true, remaining: 2 })
    } finally {
      await secondPool.close()
    }
  })
}, 20_000)

test.runIf(databaseTests)('restores capacity according to individual bucket expiry and prunes only expired history', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const limiter = createRateLimiter(platform(pool), { secret, maxWindowMs: 120_000 })
    const rule = { namespace: 'login', subject: 'person@example.test', windowMs: 60_000, limit: 3 } as const
    expect(await limiter.consume(rule)).toMatchObject({ allowed: true })
    const [bucket] = await pool.query('SELECT key FROM core.rate_limit_buckets')
    const key = bucket?.key
    if (typeof key !== 'string') throw new Error('Expected rate limit bucket')
    expect(key).toMatch(/^login:[0-9a-f]{64}$/)
    await pool.query(`UPDATE core.rate_limit_buckets SET window_start = clock_timestamp() - interval '59 seconds' WHERE key = $1`, [key])
    await pool.query(`
      INSERT INTO core.rate_limit_buckets (key, window_start, count) VALUES
      ($1, clock_timestamp() - interval '10 seconds', 2),
      ($1, clock_timestamp() - interval '121 seconds', 5)
    `, [key])
    const blocked = await limiter.consume({ ...rule, limit: 2 })
    expect(blocked).toMatchObject({ allowed: false, remaining: 0 })
    expect(blocked.resetAfterMs).toBeGreaterThan(45_000)
    await limiter.prune()
    expect(await pool.query('SELECT count FROM core.rate_limit_buckets WHERE key = $1 ORDER BY window_start', [key]))
      .toEqual([{ count: 1 }, { count: 2 }])
    await pool.query(`UPDATE core.rate_limit_buckets SET window_start = window_start - interval '2 seconds' WHERE key = $1`, [key])
    expect(await limiter.consume(rule)).toMatchObject({ allowed: true, remaining: 0 })
    expect(await limiter.consume(rule)).toMatchObject({ allowed: false, remaining: 0 })
  })
}, 20_000)
