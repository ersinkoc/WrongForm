import { expect, test } from 'vitest'
import { signatureField } from './signature.js'

const signature = { fileId: 'signature', mime: 'image/png', name: 'signature.png', size: 1024 }

test('marks signatures as sensitive and validates the pen color and PNG output', () => {
  expect(signatureField.pii).toBe(true)
  const props = signatureField.propsSchema.parse({ penColor: '#1460BF', requireDrawn: true })
  expect(props).toEqual({ penColor: '#1460bf', requireDrawn: true })
  expect(signatureField.propsSchema.safeParse({ penColor: '#abcdef00' }).success).toBe(false)
  const value = signatureField.valueSchema?.(props) ?? expect.unreachable('Expected signature value validation')
  expect(value.safeParse(signature).success).toBe(true)
  expect(value.safeParse({ ...signature, mime: 'image/jpeg' }).success).toBe(false)
})
