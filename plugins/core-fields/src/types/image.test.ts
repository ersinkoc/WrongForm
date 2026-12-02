import { expect, test } from 'vitest'
import { imageField } from './image.js'

const image = { fileId: 'picture', mime: 'image/png', name: 'picture.png', size: 2048 }

test('validates picture limits and accepts only supported raster file references', () => {
  expect(imageField.propsSchema.safeParse({ crop: { aspect: 0 } }).success).toBe(false)
  expect(imageField.propsSchema.safeParse({ maxDimension: 8193 }).success).toBe(false)
  const schema = imageField.valueSchema?.(imageField.defaultProps) ?? expect.unreachable('Expected image value validation')
  expect(schema.safeParse([image]).success).toBe(true)
  expect(schema.safeParse([image, image]).success).toBe(false)
  expect(schema.safeParse([{ ...image, mime: 'image/svg+xml' }]).success).toBe(false)
  expect(schema.safeParse([{ ...image, size: 11 * 1024 ** 2 }]).success).toBe(false)
})
