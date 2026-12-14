import { expect, test, vi } from 'vitest'
import type { DatabasePools, SqlExecutor } from '../db/pools.js'
import { createPasswordRecovery } from './password-recovery.js'
import { createOpaqueToken, digestOpaqueToken } from './session-tokens.js'

const origin = 'https://forms.example.test'
const email = 'owner@example.test'
const account = { userId: 'usr_01HF0000000000000000000000', email, locale: 'tr', isPlatformAdmin: true }
const createdAt = new Date('2026-12-14T07:00:00Z')
const optional = { required: false, tenants: [] }

function fixture() {
  const query = vi.fn<SqlExecutor['query']>()
  const database: Pick<DatabasePools, 'withPlatform'> = { withPlatform(operation, run) {
    expect(operation).toBe('identity')
    return run({ query })
  } }
  const availableFactors = vi.fn(async (): Promise<[] | null> => [])
  const verifyFactors = vi.fn(async (): Promise<[] | null> => [])
  const recovery = createPasswordRecovery(database, { origin, availableFactors, verifyFactors })
  return { query, availableFactors, verifyFactors, recovery }
}

test('only stores digests of the browser and challenge, and only returns email delivery for eligible accounts', async () => {
  const { recovery, query, availableFactors } = fixture()
  const input = { email, origin, browserToken: createOpaqueToken(), method: 'email' } as const
  await expect(recovery.begin({ ...input, origin: 'https://other.example.test' })).rejects.toMatchObject({ code: 'auth.invalid_credentials' })
  expect(query).not.toHaveBeenCalled()
  query.mockResolvedValueOnce([])
  expect((await recovery.begin(input)).recipient).toBeNull()
  expect(availableFactors).not.toHaveBeenCalled()
  query.mockResolvedValueOnce([account])
  availableFactors.mockResolvedValueOnce(null)
  expect((await recovery.begin(input)).recipient).toBeNull()
  expect(query).toHaveBeenCalledTimes(2)
  query.mockResolvedValueOnce([account]).mockResolvedValueOnce([{ required: true, tenants: [] }])
  expect((await recovery.begin(input)).recipient).toBeNull()
  expect(query).toHaveBeenCalledTimes(4)
  query.mockResolvedValueOnce([account]).mockResolvedValueOnce([optional]).mockResolvedValueOnce([{ user_id: account.userId }])
  const { challenge, recipient } = await recovery.begin(input)
  expect(recipient).toEqual({ email, locale: 'tr' })
  expect(query.mock.calls.at(-1)?.[1]).toEqual([
    account.userId, digestOpaqueToken(challenge), digestOpaqueToken(input.browserToken), origin, 'email', email,
  ])
})

test('requires a valid scope, current factors and an unconsumed proof before writing a password', async () => {
  const { recovery, query, verifyFactors } = fixture()
  const scope = { origin, method: 'passkey', challenge: createOpaqueToken() } as const
  const complete = { ...scope, newPassword: 'Fixture replacement password', browserToken: createOpaqueToken(), factors: 'assertion' }
  await expect(recovery.complete({ ...complete, browserToken: 'invalid' })).rejects.toMatchObject({ code: 'auth.invalid_credentials' })
  expect(query).not.toHaveBeenCalled()
  query.mockResolvedValueOnce([])
  await expect(recovery.complete(complete)).rejects.toMatchObject({ code: 'auth.invalid_credentials' })
  expect(verifyFactors).not.toHaveBeenCalled()
  query.mockResolvedValueOnce([{ ...account, createdAt }])
  verifyFactors.mockResolvedValueOnce(null)
  await expect(recovery.complete(complete)).rejects.toMatchObject({ code: 'auth.invalid_credentials' })
  expect(verifyFactors).toHaveBeenLastCalledWith({ query }, { ...account, createdAt }, 'assertion', scope)
  query.mockResolvedValueOnce([{ ...account, createdAt }]).mockResolvedValueOnce([optional]).mockResolvedValueOnce([])
  await expect(recovery.complete(complete)).rejects.toMatchObject({ code: 'auth.invalid_credentials' })
  expect(query.mock.calls.some(([sql]) => sql.includes('SET password_hash'))).toBe(false)

  query.mockResolvedValueOnce([{ ...account, createdAt }]).mockResolvedValueOnce([optional]).mockResolvedValueOnce([{ user_id: account.userId }])
    .mockResolvedValueOnce([{ minLength: 8, requiresBreachList: false, changed: true }]).mockResolvedValueOnce([{ count: 0 }])
    .mockResolvedValueOnce([])
  await expect(recovery.complete(complete)).resolves.toBeUndefined()
  expect(query.mock.calls.at(-2)?.[1]).toEqual([account.userId, null])
  expect(query.mock.calls.at(-1)?.[1]).toContain('auth.password.recovered')
})
