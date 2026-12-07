import { expect, test } from 'vitest'
import { aggregatePlanVersion } from './aggregate-plan-prompt.js'

const statuses = new Map([
  ['new', 'Yeni'],
  ['in_review', 'İncelemede'],
])

test('keeps the short guidance for a single statistic without a status', () => {
  expect(aggregatePlanVersion('What were the total hours in February?', statuses)).toBe(6)
  expect(aggregatePlanVersion('What was the average of the newest responses?', statuses)).toBe(6)
  expect(aggregatePlanVersion('Şubat ayında ortalama süre nedir?', statuses)).toBe(6)
})

test.each([
  'Break down January by status and escalation.',
  'How many January responses were escalated and how many were not?',
  'Ocak ayında süre alanı boş kaç yanıt var?',
  'Şubat ayı KIRILIM ver.',
  'What were the fewest hours for first-quarter IN REVIEW responses?',
  'İNCELEMEDE durumundaki ilk çeyrek yanıtlarının ortalama süresi nedir?',
  'What were the fewest hours for first-quarter in_review responses?',
])('selects detailed examples for %s', question => {
  expect(aggregatePlanVersion(question, statuses)).toBe(7)
})
