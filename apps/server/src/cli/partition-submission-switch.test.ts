import type { DatabasePools } from '@wrongform/kernel'
import { expect, test, vi } from 'vitest'
import { switchPreparedSubmissions } from './partition-submission-shadow.js'

const lockUnavailable = Object.assign(new Error('The active relation is locked'), { code: '55P03' })

test('retries a transient cutover lock in a new transaction', async () => {
  const withPlatform = vi.fn<DatabasePools['withPlatform']>()
    .mockRejectedValueOnce(lockUnavailable)
    .mockImplementationOnce((_operation, run) => run({ query: async statement =>
      statement === 'SELECT core.cutover_submissions() AS switched' ? [{ switched: true }] : [],
    }))
  await expect(switchPreparedSubmissions({ withPlatform })).resolves.toEqual({ switched: true })
  expect(withPlatform).toHaveBeenCalledTimes(2)
})

test('bounds repeated lock conflicts and reports the retryable condition', async () => {
  const withPlatform = vi.fn<DatabasePools['withPlatform']>().mockRejectedValue(lockUnavailable)
  await expect(switchPreparedSubmissions({ withPlatform })).rejects.toMatchObject({ code: 'partition.submission_cutover_busy' })
  expect(withPlatform.mock.calls.length).toBeGreaterThan(1)
  expect(withPlatform.mock.calls.length).toBeLessThanOrEqual(8)
})

test('propagates unrelated PostgreSQL errors without retrying', async () => {
  const failure = Object.assign(new Error('The statement was canceled'), { code: '57014' })
  const withPlatform = vi.fn<DatabasePools['withPlatform']>().mockRejectedValue(failure)
  await expect(switchPreparedSubmissions({ withPlatform })).rejects.toBe(failure)
  expect(withPlatform).toHaveBeenCalledTimes(1)
})
