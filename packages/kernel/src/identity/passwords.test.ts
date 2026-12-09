import { scryptSync } from 'node:crypto'
import { expect, test, vi } from 'vitest'
import type { DatabasePools, SqlExecutor } from '../db/pools.js'
import { createPasswordVerifier, hashPassword, passwordCredentialsSchema, verifyPasswordHash } from './passwords.js'

test('retains a serializable email contract for OpenAPI while normalizing the runtime value', () => {
  expect(passwordCredentialsSchema.toJSONSchema()).toMatchObject({
    properties: { email: { format: 'email' }, password: { maxLength: 1_024 } },
  })
  expect(passwordCredentialsSchema.parse({ email: ' Person@EXAMPLE.test ', password: ' q ' }))
    .toEqual({ email: 'person@example.test', password: ' q ' })
})

test('derives canonical salted keys at the configured scrypt cost and preserves password bytes', async () => {
  const password = ' Ğüçlü örnek parola '
  const encoded = await hashPassword(password)
  expect(encoded).not.toBe(await hashPassword(password))
  const [algorithm, version, salt = '', key = ''] = encoded.split('$')
  expect([algorithm, version]).toEqual(['scrypt', 'v1'])
  expect(Buffer.from(salt, 'base64url')).toHaveLength(16)
  const expected = scryptSync(password, Buffer.from(salt, 'base64url'), 32, { N: 32_768, r: 8, p: 1, maxmem: 64 * 1024 ** 2 })
  expect(key).toBe(expected.toString('base64url'))
  await expect(verifyPasswordHash(password, encoded)).resolves.toBe(true)
  await expect(verifyPasswordHash(password.trim(), encoded)).resolves.toBe(false)
  await expect(verifyPasswordHash(password, 'scrypt$v1$invalid$key')).resolves.toBe(false)
  await expect(verifyPasswordHash(password, null)).resolves.toBe(false)
  await expect(hashPassword('')).rejects.toMatchObject({ code: 'validation.password' })
})

test('reads the stronger scrypt profile without changing the existing writer', async () => {
  const password = 'Synthetic stronger profile password'
  const salt = Buffer.alloc(16, 13)
  const key = scryptSync(password, salt, 32, { N: 32_768, r: 8, p: 3, maxmem: 64 * 1024 ** 2 })
  const encoded = salt.toString('base64url') + '$' + key.toString('base64url')
  await expect(verifyPasswordHash(password, 'scrypt$v2$' + encoded)).resolves.toBe(true)
  await expect(verifyPasswordHash(password + ' ', 'scrypt$v2$' + encoded)).resolves.toBe(false)
  await expect(verifyPasswordHash(password, 'scrypt$v3$' + encoded)).resolves.toBe(false)
  await expect(hashPassword(password)).resolves.toMatch(/^scrypt\$v1\$/u)
})

test('resolves only a matching active identity and avoids an identity database query for invalid input', async () => {
  const query = vi.fn<SqlExecutor['query']>()
  const db: Pick<DatabasePools, 'withPlatform'> = { withPlatform(operation, run) {
    expect(operation).toBe('identity')
    return run({ query })
  } }
  const check = createPasswordVerifier(db)
  const credentials = { email: ' Person@Example.test ', password: 'fixture-pass' }
  await expect(check.verify({ ...credentials, email: 'malformed' })).resolves.toBeNull()
  expect(query).not.toHaveBeenCalled()
  const password_hash = await hashPassword(credentials.password)
  query.mockResolvedValueOnce([{ id: 'usr_fixture', password_hash }])
  await expect(check.verify(credentials)).resolves.toBe('usr_fixture')
  expect(query.mock.lastCall?.[1]).toEqual(['person@example.test'])
  query.mockResolvedValueOnce([])
  await expect(check.verify(credentials)).resolves.toBeNull()
  query.mockResolvedValueOnce([{ id: 'usr_fixture', password_hash }])
  await expect(check.verify({ ...credentials, password: 'another-password' })).resolves.toBeNull()
})
