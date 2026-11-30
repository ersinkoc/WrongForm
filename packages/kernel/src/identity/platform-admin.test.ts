import { expect, test, vi } from 'vitest'
import type { DatabasePool, SqlParameter } from '../db/pools.js'
import { createFirstPlatformAdmin, createFirstPlatformAdminInDatabase, hasPlatformAdmin } from './platform-admin.js'
import { verifyPasswordHash } from './passwords.js'

const input = { email: ' Operator@Example.test ', name: ' Operator ', password: ' example secret ' }

function setup({ administrator = false, collision = false }: { administrator?: boolean; collision?: boolean } = {}) {
  const query = vi.fn(async (statement: string, parameters?: readonly SqlParameter[]) => {
    if (statement.includes('WHERE is_platform_admin')) return administrator ? [{ id: 'current' }] : []
    if (statement.includes('INSERT INTO core.users')) return collision ? [] : [{ id: parameters?.[0] }]
    return []
  })
  const pool: DatabasePool = { query, transaction: run => run({ query }), async close() {} }
  return { pool, query }
}

test('normalizes login credentials, hashes the password and records a system audit', async () => {
  const { pool, query } = setup()
  const admin = await createFirstPlatformAdmin(pool, input)
  expect(admin.id).toMatch(/^usr_[0-9A-HJKMNP-TV-Z]{26}$/u)
  const write = query.mock.calls.find(([sql]) => sql.includes('INSERT INTO core.users'))?.[1]
  expect(write?.slice(0, 3)).toEqual([admin.id, 'operator@example.test', 'Operator'])
  const hash = write?.[3]
  if (typeof hash !== 'string') expect.unreachable('Missing password hash')
  expect(await verifyPasswordHash(input.password, hash)).toBe(true)
  const audit = query.mock.calls.find(([sql]) => sql.includes('INSERT INTO core.audit_log'))?.[1]
  expect(audit?.slice(4)).toEqual([{ type: 'system', id: null }, 'auth.platform_admin.created', 'user', admin.id, {}])
})

test('rejects invalid setup input before accessing the database', async () => {
  const { pool, query } = setup()
  for (const invalid of [{ email: 'wrong' }, { name: ' ' }, { password: '' }]) {
    await expect(createFirstPlatformAdmin(pool, { ...input, ...invalid })).rejects.toMatchObject({ code: 'validation.platform_admin' })
  }
  expect(query).not.toHaveBeenCalled()
})

test('keeps existing administrators and normal accounts unchanged', async () => {
  const existing = setup({ administrator: true })
  await expect(createFirstPlatformAdmin(existing.pool, input)).rejects.toMatchObject({ code: 'conflict.platform_admin_exists' })
  expect(existing.query.mock.calls.some(([sql]) => sql.includes('INSERT INTO core.users'))).toBe(false)
  const ordinary = setup({ collision: true })
  await expect(createFirstPlatformAdmin(ordinary.pool, input)).rejects.toMatchObject({ code: 'conflict.platform_admin_email' })
  expect(ordinary.query.mock.calls.some(([sql]) => sql.includes('INSERT INTO core.audit_log'))).toBe(false)
})

test('provisions through the runtime identity transaction without switching roles', async () => {
  const { pool, query } = setup()
  const admin = await createFirstPlatformAdminInDatabase({
    withPlatform(operation, run) {
      expect(operation).toBe('identity')
      return pool.transaction(run)
    },
  }, input)
  expect(admin.id).toMatch(/^usr_/u)
  expect(query.mock.calls.some(([sql]) => sql.includes('SET LOCAL ROLE'))).toBe(false)
  expect(await hasPlatformAdmin(setup({ administrator: true }).pool)).toBe(true)
})
