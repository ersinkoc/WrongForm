import { newId, runCoreMigrations, SecretKeyRing, SecretStore } from '@wrongform/kernel'
import type { DatabasePools } from '@wrongform/kernel'
import { expect, test } from 'vitest'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('round-trips encrypted bytea across key rotation and tenant scopes', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const db: DatabasePools = {
      withTenant(tenantId, run) {
        return pool.transaction(async tx => {
          await tx.query('SET LOCAL ROLE wrongform_app')
          await tx.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId])
          return run(tx)
        })
      },
      withPlatform(_operation, run) {
        return pool.transaction(async tx => {
          await tx.query('SET LOCAL ROLE wrongform_platform')
          return run(tx)
        })
      },
      close: () => pool.close(),
    }
    const previous = { version: 1, key: new Uint8Array(32).fill(42) }
    const current = { version: 2, key: new Uint8Array(32).fill(64) }
    const first = { tenantId: newId('tnt'), owner: 'demo-plugin', name: 'apiKey' }
    const second = { ...first, tenantId: newId('tnt') }
    const platform = { ...first, tenantId: null }
    const old = new SecretStore(db, new SecretKeyRing(1, [previous]))
    await old.put(first, 'first-secret')
    await old.put(second, 'second-secret')
    await old.put(platform, 'platform-secret')
    const rotated = new SecretStore(db, new SecretKeyRing(2, [previous, current]))
    expect(await rotated.get(first)).toBe('first-secret')
    expect(await rotated.get(second)).toBe('second-secret')
    expect(await rotated.get(platform)).toBe('platform-secret')
    expect(await rotated.get({ ...first, owner: 'other-plugin' })).toBeNull()
    await rotated.put(first, 'next-secret')
    await rotated.put(platform, 'next-platform-secret')
    expect(await rotated.get(first)).toBe('next-secret')
    expect(await rotated.get(platform)).toBe('next-platform-secret')
    await expect(old.get(first)).rejects.toMatchObject({ code: 'secret.key_unavailable' })
    const rows = await pool.query('SELECT tenant_id, key_version, ciphertext FROM core.secrets')
    expect(rows).toHaveLength(3)
    expect(rows).toContainEqual({ tenant_id: first.tenantId, key_version: 2, ciphertext: expect.any(Buffer) })
    expect(rows).toContainEqual({ tenant_id: second.tenantId, key_version: 1, ciphertext: expect.any(Buffer) })
    expect(rows).toContainEqual({ tenant_id: null, key_version: 2, ciphertext: expect.any(Buffer) })
  })
})
