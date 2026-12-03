import { expect, test } from 'vitest'
import { reviewSubmission } from './submit-guard.js'

test('rejects entered honeypot text only when the published form enables it', () => {
  const input = { honeypotEnabled: true, minFillSeconds: 0, elapsedMs: 2000, honeypotValue: '' }
  expect(reviewSubmission(input)).toBe('allow')
  expect(reviewSubmission({ ...input, honeypotValue: 'populated' })).toBe('reject')
  expect(reviewSubmission({ ...input, honeypotValue: ' ' })).toBe('reject')
  expect(reviewSubmission({ ...input, honeypotEnabled: false, honeypotValue: 'populated' })).toBe('allow')
})

test('permits a response exactly at the published duration threshold', () => {
  const input = { honeypotEnabled: true, minFillSeconds: 5, elapsedMs: 4999, honeypotValue: '' }
  expect(reviewSubmission(input)).toBe('reject')
  expect(reviewSubmission({ ...input, elapsedMs: 5000 })).toBe('allow')
  expect(reviewSubmission({ ...input, elapsedMs: 0, minFillSeconds: 0 })).toBe('allow')
})
