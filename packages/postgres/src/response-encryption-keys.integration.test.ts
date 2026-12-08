import { newId, ResponseKeyRing, runCoreMigrations, TenantResponseKeyStore, WfError } from '@wrongform/kernel'
import { expect, test } from 'vitest'
import { identityDatabase } from './identity-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('creates one wrapped key per tenant, rotates without losing older response keys and rolls back', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const tenantId = newId('tnt')
    const otherId = newId('tnt')
    await pool.query("INSERT INTO core.plans (id, name, limits) VALUES ('keys-fixture','Keys fixture','{}')")
    await pool.query(`INSERT INTO core.tenants (id, slug, name, status, plan_id) VALUES
      ($1,'keys-a','Key tenant A','active','keys-fixture'), ($2,'keys-b','Key tenant B','active','keys-fixture')`, [tenantId, otherId])
    const database = identityDatabase(pool)
    const local = new ResponseKeyRing(1, [{ version: 1, key: Buffer.alloc(32, 99) }])
    const store = new TenantResponseKeyStore(local)
    const current = (scope: string) => database.withTenant(scope, tx => store.current(tx, scope))
    const [active, ...replays] = await Promise.all(Array.from({ length: 5 }, () => current(tenantId)))
    expect(active).toMatchObject({ version: 1 })
    expect(replays).toEqual(Array.from({ length: 4 }, () => active))

    const staffKey = await current(otherId)
    expect(staffKey.version).toBe(1)
    expect(staffKey.key).not.toEqual(active?.key)
    await expect(database.withTenant(tenantId, tx => store.forVersion(tx, otherId, 1))).rejects.toMatchObject({ code: 'encryption.key_unavailable' })
    const [stored] = await pool.query('SELECT wrapped_dek AS wrapped, kek_ref AS ref FROM core.encryption_keys WHERE tenant_id = $1', [tenantId])
    expect(stored).toMatchObject({ ref: 'master:v1' })
    expect(stored?.wrapped).not.toEqual(active?.key)

    let failedKey: Uint8Array | undefined
    const asynchronous = new TenantResponseKeyStore({
      async wrap(scope, key, tx) {
        expect(await tx.query("SELECT current_setting('app.tenant_id') AS tenant")).toEqual([{ tenant: scope.tenantId }])
        if (scope.version === 3) {
          failedKey = key
          throw new WfError('kms.unavailable', 'The test key protector is unavailable')
        }
        return local.wrap(scope, key)
      },
      async unwrap(scope, wrapped, tx) {
        expect(await tx.query("SELECT current_setting('app.tenant_id') AS tenant")).toEqual([{ tenant: scope.tenantId }])
        return local.unwrap(scope, wrapped)
      },
    })
    const rotated = await database.withTenant(tenantId, tx => asynchronous.rotate(tx, tenantId, 1))
    expect(rotated.version).toBe(2)
    expect(rotated.key).not.toEqual(active?.key)
    expect(await current(tenantId)).toEqual(rotated)
    expect(await database.withTenant(tenantId, tx => store.forVersion(tx, tenantId, 1))).toEqual(active)
    expect(await current(otherId)).toEqual(staffKey)

    await database.withTenant(tenantId, async tx => {
      await expect(asynchronous.rotate(tx, tenantId, 2)).rejects.toMatchObject({ code: 'kms.unavailable' })
      expect(await store.current(tx, tenantId)).toEqual(rotated)
    })
    expect(Array.from(failedKey ?? [])).toEqual(Array<number>(32).fill(0))

    await expect(database.withTenant(tenantId, async tx => {
      expect((await store.rotate(tx, tenantId)).version).toBe(3)
      throw new Error('Cancel the response key rotation')
    })).rejects.toThrow('Cancel the response key rotation')
    expect(await current(tenantId)).toEqual(rotated)
    await expect(database.withTenant(tenantId, tx => store.forVersion(tx, tenantId, 3))).rejects.toMatchObject({ code: 'encryption.key_unavailable' })
    expect(await pool.query('SELECT version, retired_at IS NOT NULL AS retired FROM core.encryption_keys WHERE tenant_id = $1 ORDER BY version',
      [tenantId])).toEqual([{ version: 1, retired: true }, { version: 2, retired: false }])
  })
})
