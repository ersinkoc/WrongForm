import { createOpaqueToken } from '@wrongform/kernel'
import { expect, test } from 'vitest'
import { createTrackingAuthorization } from './tracking-authorization.js'

const masterKey = Buffer.alloc(32, 72)
const locator = createOpaqueToken()
const issuedAt = new Date('2026-12-09T12:00:00Z')
const expiresAt = new Date('2026-12-09T12:10:00Z')

test('preserves a deterministic browser receipt independently of the email deadline', () => {
  const authorization = createTrackingAuthorization(masterKey)
  const receipt = authorization.receipt(locator)
  expect(authorization.receipt(locator)).toBe(receipt)
  expect(authorization.read(receipt, expiresAt)).toEqual({ locator, kind: 'receipt' })
  expect(authorization.read(locator, expiresAt)).toEqual({ locator, kind: 'legacy' })
})

test('an email proof is valid only for its locator and signed ten-minute deadline', () => {
  const authorization = createTrackingAuthorization(masterKey)
  const email = authorization.email(locator, issuedAt)
  const [original, deadline, proof] = email.split('.')

  expect(authorization.read(email, issuedAt)).toEqual({ locator, kind: 'email' })
  expect(authorization.read(email, new Date(expiresAt.getTime() - 1))).toEqual({ locator, kind: 'email' })
  expect(authorization.read(email, expiresAt)).toBeUndefined()
  expect(authorization.read(email, new Date(issuedAt.getTime() - 1))).toBeUndefined()
  expect(authorization.read(`${original}.${expiresAt.getTime() - 1}.${proof}`, issuedAt)).toBeUndefined()
  expect(authorization.read(`${createOpaqueToken()}.${deadline}.${proof}`, issuedAt)).toBeUndefined()
  expect(authorization.read(`${original}.${proof}`, issuedAt)).toBeUndefined()
  expect(createTrackingAuthorization(Buffer.alloc(32, 73)).read(email, issuedAt)).toBeUndefined()
})
