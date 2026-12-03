import { matchSafePattern } from '@wrongform/plugin-sdk/client'
import type { PhoneMetaDef } from '@wrongform/plugin-sdk/client'
import { expect, test } from 'vitest'
import { registerPhones } from './phones.js'

function plans() {
  const records = new Map<string, PhoneMetaDef>()
  registerPhones({ registerPhoneMeta: plan => { records.set(plan.country, plan) } })
  return records
}

function matches(plan: PhoneMetaDef | undefined, number: string) {
  return plan?.callingCode === '+1' && matchSafePattern(number, `^(?:${plan.nationalPattern})$`).matched
}

test('adds all regions in the shared +1 plan with reserved fictional examples', () => {
  const records = [...plans().values()].filter(plan => plan.callingCode === '+1')
  expect(records).toHaveLength(25)
  for (const plan of records) {
    expect(plan.nationalPrefix).toBe('1')
    const example = plan.example.replace(/[^0-9]/gu, '')
    expect(example.slice(3)).toMatch(/^55501[0-9]{2}$/u)
    expect(matches(plan, example)).toBe(true)
  }
})

test('distinguishes overlapping country codes while preserving the original NANP rules', () => {
  const records = plans()
  expect(matches(records.get('DO'), '8495550146')).toBe(true)
  expect(matches(records.get('DO'), '2425550146')).toBe(false)
  expect(matches(records.get('JM'), '6585550146')).toBe(true)
  expect(matches(records.get('JM'), '8765550146')).toBe(true)
  expect(matches(records.get('JM'), '8761550146')).toBe(false)
  expect(matches(records.get('PR'), '9395550146')).toBe(true)
  expect(matches(records.get('VI'), '3405550146')).toBe(true)
  expect(matches(records.get('CA'), '4165550146')).toBe(true)
  expect(matches(records.get('US'), '2025550146')).toBe(true)
})
