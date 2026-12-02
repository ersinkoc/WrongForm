import { expect, test } from 'vitest'
import { phoneField } from './phone.js'

test('preserves the international prefix and validates the canonical phone string', () => {
  const props = phoneField.propsSchema.parse({})
  const normalized = phoneField.normalize?.('  +1 (202) 555-0146  ', props)
  expect(normalized).toBe('+12025550146')
  const schema = phoneField.valueSchema?.(props)
  expect(schema?.safeParse(normalized).success).toBe(true)
  expect(schema?.safeParse('+123456789012345').success).toBe(true)
  for (const invalid of ['2025550146', '+02025550146', '+1234567890123456', '+1', '+1 202 555 0146 ext 2', '--']) {
    expect(schema?.safeParse(phoneField.normalize?.(invalid, props)).success).toBe(false)
  }
  expect(phoneField.normalize?.(12025550146, props)).toBeNull()
  expect(phoneField.normalize?.('  ', props)).toBe('')
  expect(phoneField.pii).toBe(true)
})
