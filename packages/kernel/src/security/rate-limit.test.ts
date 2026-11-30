import { expect, test, vi } from 'vitest'
import type { DatabasePools, SqlExecutor } from '../db/pools.js'
import { createRateLimiter, startRateLimitCleanup } from './rate-limit.js'

test('caches only denials and keeps separate policies and subjects isolated', async () => {
  let blocked = false
  const query = vi.fn<SqlExecutor['query']>(async (_statement, parameters) => parameters?.length === 3
    ? [{ allowed: !blocked, remaining: blocked ? 0 : 2, resetAfterMs: 60_000 }] : [])
  const transactions = vi.fn()
  const db: Pick<DatabasePools, 'withPlatform'> = {
    withPlatform(operation, run) {
      transactions(operation)
      return run({ query })
    },
  }
  const limiter = createRateLimiter(db, { secret: new Uint8Array(32) })
  const rule = { namespace: 'login', subject: 'person@example.test', limit: 3, windowMs: 60_000 } as const

  expect(await limiter.consume(rule)).toMatchObject({ allowed: true, limit: 3, remaining: 2 })
  expect(await limiter.consume(rule)).toMatchObject({ allowed: true, limit: 3, remaining: 2 })
  blocked = true
  expect(await limiter.consume(rule)).toMatchObject({ allowed: false, remaining: 0 })
  expect(await limiter.consume(rule)).toMatchObject({ allowed: false, remaining: 0 })
  expect(transactions).toHaveBeenCalledTimes(3)
  await limiter.consume({ ...rule, limit: 4 })
  await limiter.consume({ ...rule, subject: 'other@example.test' })
  expect(transactions).toHaveBeenCalledTimes(5)
  await expect(limiter.consume({ ...rule, limit: 0 })).rejects.toMatchObject({ code: 'rate_limit.invalid_rule' })
  await expect(limiter.consume({ ...rule, windowMs: 3_600_001 })).rejects.toMatchObject({ code: 'rate_limit.invalid_rule' })

  const compared = query.mock.calls.filter(([, parameters]) => parameters?.length === 3)
  const bucket = compared[0]?.[1]?.[0]
  expect(bucket).toMatch(/^login:[0-9a-f]{64}$/)
  expect(compared[3]?.[1]?.[0]).toBe(bucket)
  expect(compared[4]?.[1]?.[0]).not.toBe(bucket)
  expect(JSON.stringify(query.mock.calls)).not.toContain('example.test')
})

test('rechecks a cached denial as soon as capacity may return', async () => {
  vi.useFakeTimers()
  try {
    const query = vi.fn<SqlExecutor['query']>(async (_statement, parameters) => parameters?.length === 3
      ? [{ allowed: false, remaining: 0, resetAfterMs: 35 }] : [])
    const db: Pick<DatabasePools, 'withPlatform'> = {
      withPlatform(_operation, run) { return run({ query }) },
    }
    expect(() => createRateLimiter(db, { secret: new Uint8Array() })).toThrow()
    const limiter = createRateLimiter(db, { secret: new Uint8Array(32) })
    const rule = { namespace: 'api', subject: 'key_fixture', limit: 1, windowMs: 60_000 } as const
    expect((await limiter.consume(rule)).resetAfterMs).toBe(35)
    await vi.advanceTimersByTimeAsync(20)
    expect((await limiter.consume(rule)).resetAfterMs).toBe(15)
    expect(query).toHaveBeenCalledTimes(3)
    await vi.advanceTimersByTimeAsync(15)
    expect((await limiter.consume(rule)).resetAfterMs).toBe(35)
    expect(query).toHaveBeenCalledTimes(6)
  } finally {
    vi.useRealTimers()
  }
})

test('reruns the cleanup hourly, avoids overlap and waits for active cleanup on shutdown', async () => {
  vi.useFakeTimers()
  let finish!: () => void
  const hold = new Promise<void>(resolve => { finish = resolve })
  const report = vi.fn()
  const prune = vi.fn(async () => {})
    .mockRejectedValueOnce(new Error('Database unavailable'))
    .mockImplementationOnce(() => hold)
  const stop = startRateLimitCleanup({ prune }, report)
  try {
    await vi.advanceTimersByTimeAsync(0)
    expect(prune).toHaveBeenCalledOnce()
    expect(report).toHaveBeenCalledOnce()
    await vi.advanceTimersByTimeAsync(3_600_000)
    expect(prune).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(3_600_000)
    expect(prune).toHaveBeenCalledTimes(2)
    const stopped = vi.fn()
    const stopping = stop().then(stopped)
    await vi.advanceTimersByTimeAsync(0)
    expect(stopped).not.toHaveBeenCalled()
    finish()
    await stopping
    await vi.advanceTimersByTimeAsync(3_600_000)
    expect(prune).toHaveBeenCalledTimes(2)
  } finally {
    finish()
    await stop()
    vi.useRealTimers()
  }
})
