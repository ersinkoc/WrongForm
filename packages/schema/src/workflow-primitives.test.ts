import { expect, test } from 'vitest'
import { durationMilliseconds, workflowStepIdSchema } from './workflow-primitives.js'

test('shares canonical step identifiers and fixed duration values with workflow plugins', () => {
  expect(workflowStepIdSchema.safeParse('st_review_team').success).toBe(true)
  expect(workflowStepIdSchema.safeParse('review-team').success).toBe(false)
  expect(durationMilliseconds('P1W')).toBe(604_800_000)
  expect(durationMilliseconds('P2DT10M0.25S')).toBe(173_400_250)
  expect(durationMilliseconds('PT0S')).toBe(0)
  expect(() => durationMilliseconds('P1M')).toThrow(RangeError)
  expect(() => durationMilliseconds('PT99999999999H')).toThrow(RangeError)
})
