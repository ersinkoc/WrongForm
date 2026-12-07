import { expect, test } from 'vitest'
import { durationMilliseconds, workflowSlaSchema, workflowStepIdSchema } from './workflow-primitives.js'

test('shares canonical step identifiers and fixed duration values with workflow plugins', () => {
  expect(workflowStepIdSchema.safeParse('st_review_team').success).toBe(true)
  expect(workflowStepIdSchema.safeParse('review-team').success).toBe(false)
  expect(durationMilliseconds('P1W')).toBe(604_800_000)
  expect(durationMilliseconds('P2DT10M0.25S')).toBe(173_400_250)
  expect(durationMilliseconds('PT0S')).toBe(0)
  expect(() => durationMilliseconds('P1M')).toThrow(RangeError)
  expect(() => durationMilliseconds('PT99999999999H')).toThrow(RangeError)
})

test('validates SLA units, assignees and deterministic business calendar settings', () => {
  const valid = { dueIn: 'PT8H', onTimeout: 'outcome',
    businessHours: { timezone: 'Europe/Tallinn', days: [1, 2, 3, 4, 5], from: '09:00', to: '18:00' },
    remind: [{ before: 'PT30M' }],
    escalate: { after: 'PT48H', to: { kind: 'role', roleKey: 'finance', mode: 'each' }, mode: 'add' },
  }
  expect(workflowSlaSchema.safeParse(valid).success).toBe(true)
  expect(workflowSlaSchema.safeParse({ ...valid, dueIn: 'P1Y' }).success).toBe(false)
  expect(workflowSlaSchema.safeParse({ ...valid, businessHours: { ...valid.businessHours, timezone: 'Invalid/Area' } }).success).toBe(false)
  expect(workflowSlaSchema.safeParse({ ...valid, businessHours: { ...valid.businessHours, to: '08:00' } }).success).toBe(false)
  expect(workflowSlaSchema.safeParse({ ...valid, businessHours: { ...valid.businessHours, from: '09:00\n' } }).success).toBe(false)
  expect(workflowSlaSchema.safeParse({ ...valid, businessHours: { ...valid.businessHours, days: [0] } }).success).toBe(false)
})
