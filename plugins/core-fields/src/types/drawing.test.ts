import { expect, test } from 'vitest'
import { drawingField } from './drawing.js'

const image = { fileId: 'image-fixture', name: 'background.png', size: 1024, mime: 'image/png' }

test('validates bounded canvas dimensions, image references and PNG drawings', () => {
  expect(drawingField.defaultProps).toEqual({ width: 720, height: 360 })
  expect(drawingField.propsSchema.safeParse({ width: 63 }).success).toBe(false)
  expect(drawingField.propsSchema.safeParse({ height: 2049 }).success).toBe(false)
  expect(drawingField.propsSchema.safeParse({ width: 800, height: 480, background: image }).success).toBe(true)
  expect(drawingField.propsSchema.safeParse({ background: { ...image, mime: 'text/plain' } }).success).toBe(false)
  const value = drawingField.valueSchema?.(drawingField.defaultProps) ?? expect.unreachable('Expected drawing value validation')
  expect(value.safeParse(image).success).toBe(true)
  expect(value.safeParse({ ...image, size: 0 }).success).toBe(false)
})
