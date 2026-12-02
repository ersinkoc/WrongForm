import { expect, test } from 'vitest'
import { toggleField } from './toggle.js'

test('preserves a closed switch as an explicit boolean answer', () => {
  const props = toggleField.propsSchema.parse({ onLabel: ' Enabled ', offLabel: 'Disabled' })
  expect(props).toEqual({ onLabel: 'Enabled', offLabel: 'Disabled' })
  expect(toggleField.valueSchema?.(props).safeParse(false)).toMatchObject({ success: true, data: false })
  expect(toggleField.valueSchema?.(props).safeParse('false').success).toBe(false)
  expect(toggleField.valueSchema?.(props).safeParse(null).success).toBe(false)
  expect(toggleField.isEmpty?.(false, props)).toBe(false)
  expect(toggleField.export?.cells(false, props, 'en')).toEqual([false])
})
