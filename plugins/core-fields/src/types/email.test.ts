import { expect, test } from 'vitest'
import { emailField } from './email.js'

test('preserves the local part and validates the normalized email in a shared schema', () => {
  const props = emailField.propsSchema.parse({})
  const normalized = emailField.normalize?.('  Ada+forms@EXAMPLE.TEST  ', props)
  expect(normalized).toBe('Ada+forms@example.test')
  const schema = emailField.valueSchema?.(props)
  expect(schema?.safeParse(normalized)).toMatchObject({ success: true, data: 'Ada+forms@example.test' })
  expect(schema?.safeParse('not-an-email').success).toBe(false)
  expect(emailField.normalize?.({ address: normalized }, props)).toBeNull()
  expect(emailField.pii).toBe(true)
})
