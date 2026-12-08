import type { DatabasePools } from '@wrongform/kernel'
import { expect, test } from 'vitest'
import { switchPreparedSubmissions } from './partition-submission-shadow.js'

const lockUnavailable = Object.assign(new Error('The active relation is locked'), { code: '55P03' })

function fixture(failure: (attempt: number) => Error | undefined) {
  let attempts = 0
  const database: Pick<DatabasePools, 'withPlatform'> = {
    async withPlatform(_operation, run) {
      const error = failure(++attempts)
      if (error) throw error
      return run({ query: async statement => statement === 'SELECT core.cutover_submissions() AS switched' ? [{ switched: true }] : [] })
    },
  }
  return { database, attempts: () => attempts }
}

test('retries a transient cutover lock in a new transaction', async () => {
  const { database, attempts } = fixture(attempt => attempt === 1 ? lockUnavailable : undefined)
  await expect(switchPreparedSubmissions(database)).resolves.toEqual({ switched: true })
  expect(attempts()).toBe(2)
})

test('bounds repeated lock conflicts and reports the retryable condition', async () => {
  const { database, attempts } = fixture(() => lockUnavailable)
  await expect(switchPreparedSubmissions(database)).rejects.toMatchObject({ code: 'partition.submission_cutover_busy' })
  expect(attempts()).toBeGreaterThan(1)
  expect(attempts()).toBeLessThanOrEqual(8)
})

test('propagates unrelated PostgreSQL errors without retrying', async () => {
  const failure = Object.assign(new Error('The statement was canceled'), { code: '57014' })
  const { database, attempts } = fixture(() => failure)
  await expect(switchPreparedSubmissions(database)).rejects.toBe(failure)
  expect(attempts()).toBe(1)
})
