import { expect, test } from 'vitest'
import { commonPasswordDigests } from './common-passwords.data.js'
import { isCommonPassword } from './common-passwords.js'
import { assertPasswordAllowed } from './passwords.js'

test('holds unique digests for the most common passwords at each supported length', () => {
  const data = Buffer.from(commonPasswordDigests, 'base64')
  const entries = Array.from({ length: data.length / 8 }, (_, index) => data.toString('hex', index * 8, index * 8 + 8))
  expect(data.length % 8).toBe(0)
  expect(entries.length).toBeGreaterThan(9000)
  expect(new Set(entries).size).toBe(entries.length)
})

test.each(['password', 'PASSWORD1', '  qwertyuiop  ', 'ｐａｓｓｗｏｒｄ', '123456789012', 'qwertyuiopasdfgh'])('recognizes %s', password => {
  expect(isCommonPassword(password)).toBe(true)
  expect(() => { assertPasswordAllowed(password, 'member@example.test') }).toThrow(expect.objectContaining({ code: 'validation.password_common' }))
})

test.each(['violet harbor 48 lanterns', 'password violet harbor', '🌿'.repeat(12)])('accepts %s', password => {
  expect(isCommonPassword(password)).toBe(false)
  expect(() => { assertPasswordAllowed(password, 'member@example.test') }).not.toThrow()
})

test('reports the account context before the common password list', () => {
  expect(() => { assertPasswordAllowed('password', 'password@example.test') })
    .toThrow(expect.objectContaining({ code: 'validation.password_context' }))
})
