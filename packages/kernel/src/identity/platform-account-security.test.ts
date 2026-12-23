import { expect, test, vi } from 'vitest'
import type { SqlExecutor } from '../db/pools.js'
import { factorResetSchema, resetAccountFactors, resetAccountFactorsInDatabase } from './factor-reset.js'
import { installationSessionTarget, requireRecentPlatformAdministrator, revokeInstallationSessions } from './installation-sessions.js'
import type { AdminSession } from './sessions.js'

const userId = 'usr_' + '1'.repeat(26)
const administrator: AdminSession = {
  id: 'ses_' + '0'.repeat(26), userId: 'usr_' + '0'.repeat(26), tenantId: null, mfaVerifiedAt: new Date(0), mfaMethod: 'totp',
  mfaPending: false, isPlatformAdmin: true, locale: 'en', primaryMethod: 'password', expiresAt: new Date(1), csrfToken: 'fixture',
}
const user = { scope: 'user', email: 'member@example.test' } as const
const reset = { email: 'member@example.test', verification: 'in-person' } as const

// Answers each statement by the first matching fragment and records what ran.
function database(answers: Readonly<Record<string, readonly Record<string, unknown>[]>>) {
  const statements: { readonly text: string; readonly values: readonly unknown[] }[] = []
  const query = vi.fn(async (text: string, values: readonly unknown[] = []) => {
    statements.push({ text, values })
    return Object.entries(answers).find(([fragment]) => text.includes(fragment))?.[1] ?? []
  })
  const sql = { query } as unknown as SqlExecutor
  return { sql, wrote: (value: string) => statements.some(entry => JSON.stringify(entry).includes(value)),
    values: (fragment: string) => statements.find(entry => entry.text.includes(fragment))?.values }
}
const recent = { "interval '10 minutes'": [{ id: administrator.id }] }

test('requires a platform administrator with a recent verified second factor', async () => {
  for (const change of [{ isPlatformAdmin: false }, { mfaPending: true }, { mfaVerifiedAt: null }]) {
    const { sql, wrote } = database(recent)
    await expect(requireRecentPlatformAdministrator(sql, { ...administrator, ...change })).rejects.toMatchObject({ code: 'auth.forbidden' })
    expect(wrote('')).toBe(false)
  }
  await expect(requireRecentPlatformAdministrator(database({}).sql, administrator))
    .rejects.toMatchObject({ code: 'auth.session_reauthentication_required' })
  await expect(requireRecentPlatformAdministrator(database(recent).sql, administrator)).resolves.toBeUndefined()
})

test('ends sessions in the requested scope and keeps the administrator signed in', async () => {
  const one = database({ ...recent, 'FROM core.users': [{ id: userId }], 'UPDATE core.sessions': [{ count: 2 }] })
  await expect(revokeInstallationSessions(one.sql, administrator, user)).resolves.toEqual({ count: 2 })
  expect(one.values('UPDATE core.sessions')).toEqual([administrator.id, userId])
  expect(one.wrote('platform-admin')).toBe(true)

  const all = database({ ...recent, 'UPDATE core.sessions': [{ count: 0 }] })
  await expect(revokeInstallationSessions(all.sql, administrator, { scope: 'all' })).resolves.toEqual({ count: 0 })
  expect(all.values('UPDATE core.sessions')).toEqual([administrator.id, null])
  expect(all.wrote('auth.sessions.revoked')).toBe(true)

  const missing = database(recent)
  await expect(revokeInstallationSessions(missing.sql, administrator, user)).rejects.toMatchObject({ code: 'account.not_found' })
  expect(missing.wrote('UPDATE core.sessions')).toBe(false)
  expect(installationSessionTarget.safeParse({ scope: 'all', email: user.email }).success).toBe(false)
})

const resetAnswers = (platformAdmin: boolean) => ({
  'is_platform_admin AS': [{ id: userId, platformAdmin }], 'DELETE FROM core.auth_identities': [{ user_id: userId }],
  'UPDATE core.passkey_credentials': [{ count: 1 }], 'UPDATE core.sessions': [{ count: 3 }],
})

test('removes every factor, closes sessions and requests a notice for a member account', async () => {
  const member = database(resetAnswers(false))
  await expect(resetAccountFactors(member.sql, reset, { requestId: 'fixture', administratorId: administrator.userId }))
    .resolves.toEqual({ authenticator: true, passkeys: 1, sessions: 3 })
  expect(member.wrote('auth.factors.reset')).toBe(true)
  expect(member.wrote('account.factors_reset')).toBe(true)
  await expect(resetAccountFactors(database({}).sql, reset, { requestId: 'fixture' })).rejects.toMatchObject({ code: 'account.not_found' })
  expect(factorResetSchema.safeParse({ ...reset, verification: 'email' }).success).toBe(false)
})

test('lets only the operator reset a platform administrator', async () => {
  const web = database(resetAnswers(true))
  await expect(resetAccountFactors(web.sql, reset, { requestId: 'fixture', administratorId: administrator.userId }))
    .rejects.toMatchObject({ code: 'conflict.platform_admin_factors' })
  expect(web.wrote('DELETE FROM')).toBe(false)

  const operator = database(resetAnswers(true))
  await expect(resetAccountFactorsInDatabase({ withPlatform: (_operation, run) => run(operator.sql) }, reset))
    .resolves.toEqual({ authenticator: true, passkeys: 1, sessions: 3 })
  expect(operator.wrote('pg_advisory_xact_lock')).toBe(true)
  expect(operator.wrote('auth.factors.reset')).toBe(true)
})
