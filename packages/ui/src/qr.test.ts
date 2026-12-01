import { expect, test } from 'vitest'
import { createQrMatrix } from './qr.js'

const enrollment = 'otpauth://totp/WrongForm:test%40example.test?secret=JBSWY3DPEHPK3PXP&issuer=WrongForm&algorithm=SHA1&digits=6&period=30'

// Test all valid mask outputs against independent Python qrcode 8.2 fixtures in L byte mode.
test.each([
  [enrollment, 41, ['bbfcb4c58ad5bfbe', '73793a87cd35b157', '88bae72e0a58a906', 'f6d5286a5a995e0d',
    'f34aeaf3085051a5', '9f1a501cd7ae069f', 'bf66b1cc7b69986e', '83d9523da1dbcc6e']],
  ['https://example.test/' + 'z'.repeat(455), 77, ['2742a8066c7ff56f', '0103dba2498a88ac', 'f76f70868620f3de', '4f4a03685c548a35',
    'bbb863f228efb89c', '9b6a75e1701eca72', 'f213701ddadf6a51', '83c76149e4b376d3']],
] as const)('encodes reference payload %#', async (payload, size, digests) => {
  const matrix = createQrMatrix(payload) ?? expect.unreachable('Expected an encodable payload')
  expect(matrix.size).toBe(size)
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', Uint8Array.from(matrix.modules)))
  expect(digests).toContain(Array.from(hash.subarray(0, 8), byte => byte.toString(16).padStart(2, '0')).join(''))
})

test('chooses a version using UTF-8 bytes and handles maximum capacity', () => {
  expect(createQrMatrix('a'.repeat(17))?.size).toBe(21)
  expect(createQrMatrix('a'.repeat(18))?.size).toBe(25)
  expect(createQrMatrix('ş'.repeat(9))?.size).toBe(25)
  expect(createQrMatrix('a'.repeat(2_953))?.size).toBe(177)
  expect(createQrMatrix('a'.repeat(2_954))).toBeUndefined()
})
