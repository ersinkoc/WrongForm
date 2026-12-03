import { expect, test } from 'vitest'
import { newId } from './ids.js'
import { createPrivacyRequestSchema, privacyRequestPageSchema } from './privacy.js'

test('normalizes the subject address and keeps it outside the request history representation', () => {
  expect(createPrivacyRequestSchema.parse({ kind: 'export', email: '  SUBJECT@Example.test ' }))
    .toEqual({ kind: 'export', email: 'subject@example.test' })
  expect(createPrivacyRequestSchema.safeParse({ kind: 'erase', email: 'bad email' }).success).toBe(false)
  const request = { id: newId('gdr'), kind: 'erase', status: 'recorded', createdAt: '2026-03-16T12:15:00Z', completedAt: null }
  expect(privacyRequestPageSchema.parse({ items: [request], nextCursor: null })).toEqual({ items: [request], nextCursor: null })
  expect(privacyRequestPageSchema.safeParse({ items: [{ ...request, email: 'subject@example.test' }], nextCursor: null }).success).toBe(false)
})
