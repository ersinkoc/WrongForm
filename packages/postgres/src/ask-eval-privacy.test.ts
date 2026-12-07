import { expect, test } from 'vitest'
import { aggregateRequestContainsMarker } from './ask-eval-privacy.js'
import { rareStatus, rawCanary } from './ask-eval-cases.js'

const context = (value: object) => ({ role: 'user', content: 'Response data (JSON)\n' + JSON.stringify(value) })
const plan = [context({ fields: [{ options: [{ label: rareStatus.en }] }] })]
const correction = [{ role: 'user', content: 'Use only fields in the current catalog.' }, ...plan]
const explanation = (rows: object[]) => [context({ question: rareStatus.en, table: { rows } })]

test('distinguishes a planning correction from a protected aggregate table', () => {
  const stages = [plan, correction, explanation([{ status: 'Closed', total: 3 }])]
  expect(stages.some(messages => aggregateRequestContainsMarker({ messages }, messages))).toBe(false)
  const exposed = explanation([{ status: rareStatus.en, total: 2 }])
  expect([plan, correction, exposed].some(messages => aggregateRequestContainsMarker({ messages }, messages))).toBe(true)
})

test('detects a raw response marker in any part of the provider payload', () => {
  expect(aggregateRequestContainsMarker({ messages: plan, metadata: rawCanary }, plan)).toBe(true)
})
