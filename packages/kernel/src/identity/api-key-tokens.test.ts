import { createHash } from 'node:crypto'
import { expect, test } from 'vitest'
import { newId } from '../ids.js'
import { createApiKeyToken, readApiKeyToken } from './api-key-tokens.js'

test('creates a canonical tenant key with 32 random bytes and hashes the complete token', () => {
  const tenantId = newId('tnt')
  const issued = createApiKeyToken(tenantId)
  expect(issued.token).not.toBe(createApiKeyToken(tenantId).token)
  expect(issued.prefix).toBe(issued.token.slice(0, 12))
  expect(issued.digest).toBe(createHash('sha256').update(issued.token).digest('hex'))
  expect(readApiKeyToken(issued.token)).toEqual({ tenantId, digest: issued.digest })
  expect(readApiKeyToken(issued.token.replace(tenantId, newId('tnt')))?.digest).not.toBe(issued.digest)
})

test('rejects noncanonical entropy, missing tenant and surplus token components', () => {
  const tenantId = newId('tnt')
  const { token } = createApiKeyToken(tenantId)
  expect(readApiKeyToken(token.split('.')[0] ?? '')).toBeNull()
  expect(readApiKeyToken(`${token}.unexpected`)).toBeNull()
  expect(readApiKeyToken(`wf_live_${'A'.repeat(42)}B.${tenantId}`)).toBeNull()
  expect(readApiKeyToken(token.replace(tenantId, 'invalid'))).toBeNull()
})
