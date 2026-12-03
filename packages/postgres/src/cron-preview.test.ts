import { expect, test } from 'vitest'
import { PostgresJobQueue } from './pg-boss.js'

const clock = () => new PostgresJobQueue('postgres://fixture:fixture@127.0.0.1:1/fixture', () => {})

test('previews the next schedule without a database connection and respects the tenant time zone', () => {
  const queue = clock()
  const from = new Date('2026-03-28T07:00:00Z')
  expect(queue.nextCronOccurrence('0 9 * * *', 'Europe/Tallinn', from).toISOString()).toBe('2026-03-29T06:00:00.000Z')
  expect(queue.nextCronOccurrence('0 9 * * *', 'UTC', from).toISOString()).toBe('2026-03-28T09:00:00.000Z')
})

test('returns a stable validation error for an invalid schedule or time zone', () => {
  const queue = clock()
  const from = new Date('2026-03-28T07:00:00Z')
  expect(() => queue.nextCronOccurrence('90 3 * * *', 'UTC', from)).toThrow(expect.objectContaining({ code: 'validation.export_schedule_cron' }))
  expect(() => queue.nextCronOccurrence('0 3 * * *', 'Wrong/Zone', from)).toThrow(expect.objectContaining({ code: 'validation.export_schedule_cron' }))
})
