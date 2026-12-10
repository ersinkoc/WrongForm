import { scryptSync } from 'node:crypto'
import { expect, test, vi } from 'vitest'
import type { DatabasePools, SqlExecutor } from '../db/pools.js'
import { changePasswordSchema, createPasswordVerifier, hashPassword, passwordCredentialsSchema, verifyPasswordHash } from './passwords.js'
import { firstPlatformAdminSchema, firstPlatformAdminSetupSchema } from './platform-admin.js'

test('retains a serializable email contract for OpenAPI while normalizing the runtime value', () => {
  expect(passwordCredentialsSchema.toJSONSchema()).toMatchObject({
    properties: { email: { format: 'email' }, password: { maxLength: 1_024 } },
  })
  expect(passwordCredentialsSchema.parse({ email: ' Person@EXAMPLE.test ', password: ' q ' }))
    .toEqual({ email: 'person@example.test', password: ' q ' })
})

test('requires eight Unicode code points when provisioning an administrator', () => {
  const account = { email: 'person@example.test', name: 'Test administrator' }
  for (const schema of [firstPlatformAdminSchema, firstPlatformAdminSetupSchema]) {
    expect(schema.safeParse({ ...account, password: 'a'.repeat(7) }).success).toBe(false)
    expect(schema.safeParse({ ...account, password: '🌿'.repeat(7) }).success).toBe(false)
    expect(schema.safeParse({ ...account, password: '🌿'.repeat(8) }).success).toBe(true)
    expect(schema.toJSONSchema()).toMatchObject({ properties: { password: { minLength: 8 } } })
  }
})

test('rejects hints and knowledge-based questions in password requests', () => {
  const credentials = { email: 'person@example.test', password: 'Synthetic password' }
  const setup = { ...credentials, name: 'Test administrator' }
  const change = { currentPassword: credentials.password, newPassword: 'Synthetic replacement password' }
  for (const extra of [{ passwordHint: 'Fixture hint' }, { securityQuestion: 'Fixture question' }, { securityAnswer: 'Fixture answer' }]) {
    expect(passwordCredentialsSchema.safeParse({ ...credentials, ...extra }).success).toBe(false)
    expect(firstPlatformAdminSetupSchema.safeParse({ ...setup, ...extra }).success).toBe(false)
    expect(changePasswordSchema.safeParse({ ...change, ...extra }).success).toBe(false)
  }
})

test('derives canonical salted keys at the configured scrypt cost and preserves password bytes', async () => {
  const password = ' Ğüçlü örnek parola '
  const encoded = await hashPassword(password)
  expect(encoded).not.toBe(await hashPassword(password))
  const [algorithm, version, salt = '', key = ''] = encoded.split('$')
  expect([algorithm, version]).toEqual(['scrypt', 'v2'])
  expect(Buffer.from(salt, 'base64url')).toHaveLength(16)
  const expected = scryptSync(password, Buffer.from(salt, 'base64url'), 32, { N: 32_768, r: 8, p: 3, maxmem: 64 * 1024 ** 2 })
  expect(key).toBe(expected.toString('base64url'))
  await expect(verifyPasswordHash(password, encoded)).resolves.toBe(true)
  await expect(verifyPasswordHash(password.trim(), encoded)).resolves.toBe(false)
  await expect(verifyPasswordHash(password, 'scrypt$v1$invalid$key')).resolves.toBe(false)
  await expect(verifyPasswordHash(password, null)).resolves.toBe(false)
  await expect(hashPassword('')).rejects.toMatchObject({ code: 'validation.password' })
})

test('reads both scrypt profiles and declines unknown versions', async () => {
  const password = 'Synthetic stronger profile password'
  const salt = Buffer.alloc(16, 13)
  const key = scryptSync(password, salt, 32, { N: 32_768, r: 8, p: 3, maxmem: 64 * 1024 ** 2 })
  const encoded = salt.toString('base64url') + '$' + key.toString('base64url')
  await expect(verifyPasswordHash(password, 'scrypt$v2$' + encoded)).resolves.toBe(true)
  await expect(verifyPasswordHash(password + ' ', 'scrypt$v2$' + encoded)).resolves.toBe(false)
  await expect(verifyPasswordHash(password, 'scrypt$v3$' + encoded)).resolves.toBe(false)
  await expect(verifyPasswordHash(password, legacyHash(password))).resolves.toBe(true)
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

function legacyHash(password: string): string {
  const salt = Buffer.alloc(16, 14)
  const key = scryptSync(password, salt, 32, { N: 32_768, r: 8, p: 1, maxmem: 64 * 1024 ** 2 })
  return 'scrypt$v1$' + salt.toString('base64url') + '$' + key.toString('base64url')
}

test('updates a verified legacy credential only while the stored hash is current', async () => {
  const credentials = { email: 'person@example.test', password: 'Legacy fixture password' }
  const stored = legacyHash(credentials.password)
  const query = vi.fn<SqlExecutor['query']>().mockResolvedValueOnce([{ id: 'usr_fixture', password_hash: stored }])
    .mockImplementationOnce(async (_sql, params) => [{ password_hash: params?.[2] }])
  const check = createPasswordVerifier({ withPlatform(_operation, run) { return run({ query }) } })
  await expect(check.verify(credentials)).resolves.toBe('usr_fixture')
  expect(query).toHaveBeenLastCalledWith(expect.stringContaining('AND password_hash = $2'),
    ['usr_fixture', stored, expect.stringMatching(/^scrypt\$v2\$/u)])
  const upgraded = query.mock.lastCall?.[1]?.[2]
  await expect(verifyPasswordHash(credentials.password, typeof upgraded === 'string' ? upgraded : null)).resolves.toBe(true)
})

test('rechecks the current hash when another request wins a legacy upgrade race', async () => {
  const credentials = { email: 'person@example.test', password: 'Legacy fixture password' }
  const stored = legacyHash(credentials.password)
  for (const password of [credentials.password, 'Fresh fixture password']) {
    const current = await hashPassword(password)
    const query = vi.fn<SqlExecutor['query']>().mockResolvedValueOnce([{ id: 'usr_fixture', password_hash: stored }])
      .mockResolvedValueOnce([]).mockResolvedValueOnce([{ password_hash: current }])
    const check = createPasswordVerifier({ withPlatform(_operation, run) { return run({ query }) } })
    await expect(check.verify(credentials)).resolves.toBe(password === credentials.password ? 'usr_fixture' : null)
    expect(query).toHaveBeenLastCalledWith(expect.stringContaining('SELECT password_hash'), ['usr_fixture'])
    expect(query).toHaveBeenCalledTimes(3)
  }
})
