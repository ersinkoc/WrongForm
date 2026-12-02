import { fileURLToPath } from 'node:url'
import { newId, PluginKv, runMigrations } from '@wrongform/kernel'
import type { DatabasePool, DatabasePools } from '@wrongform/kernel'
import { expect, test } from 'vitest'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('provisions plugin KV and isolates tenants, plugins and expired data', async () => {
  await withTestDatabase(async ({ pool }) => {
    const rollback = new Error('End the KV integration test transaction')
    await expect(pool.transaction(async sql => {
      await sql.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED')
      const installation: DatabasePool = {
        ...pool,
        transaction: run => run({
          query: async (statement, parameters) => statement.startsWith('SET TRANSACTION') ? [] : sql.query(statement, parameters),
        }),
      }
      const names = ['kv-fixture-first', 'kv-fixture-second']
      const packageDirectory = fileURLToPath(new URL('../', import.meta.url))
      const plugins = names.map(id => ({
        packageDirectory, manifest: { id, version: '1.0.0', dependsOn: {}, permissions: ['storage:own'] },
      }))
      const result = await runMigrations(installation, { plugins })
      expect(result.plugins['kv-fixture-first']?.applied).toEqual(['kernel:kv-v1'])
      expect(result.plugins['kv-fixture-second']?.applied).toEqual(['kernel:kv-v1'])
      const db: DatabasePools = {
        async withTenant(tenantId, run) {
          await sql.query('SET LOCAL ROLE wrongform_app')
          await sql.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId])
          try {
            return await run(sql)
          } finally {
            await sql.query('RESET ROLE')
          }
        },
        async withPlatform() { throw new Error('Expected tenant KV') },
        async close() {},
      }
      const kv = new PluginKv(db)
      const first = 'kv-fixture-first'
      const second = 'kv-fixture-second'
      const firstTenant = newId('tnt')
      const secondTenant = newId('tnt')
      await kv.set(first, firstTenant, 'shared', 'first tenant', 60)
      await kv.set(first, secondTenant, 'shared', 22)
      await kv.set(second, firstTenant, 'shared', true)
      expect(await kv.get(first, firstTenant, 'shared')).toBe('first tenant')
      expect(await kv.get(first, secondTenant, 'shared')).toBe(22)
      expect(await kv.get(second, firstTenant, 'shared')).toBe(true)
      expect(await db.withTenant(firstTenant, tx => tx.query('SELECT tenant_id FROM plugin_kv_fixture_first.kv'))).toEqual([{ tenant_id: firstTenant }])
      expect(await sql.query("SELECT relforcerowsecurity AS forced FROM pg_catalog.pg_class WHERE oid = 'plugin_kv_fixture_first.kv'::regclass"))
        .toEqual([{ forced: true }])
      const [ttl] = await sql.query(`UPDATE plugin_kv_fixture_first.kv SET expires_at = now() - interval '1 second'
        WHERE tenant_id = $1 AND key = 'shared' AND expires_at = now() + interval '60 seconds'
        RETURNING key`, [firstTenant])
      expect(ttl).toEqual({ key: 'shared' })
      expect(await kv.get(first, firstTenant, 'shared')).toBeNull()
      await kv.set(first, firstTenant, 'shared', { previous: false })
      expect(await kv.get(first, firstTenant, 'shared')).toEqual({ previous: false })
      await kv.delete(first, firstTenant, 'shared')
      expect(await kv.get(first, firstTenant, 'shared')).toBeNull()
      expect(await kv.get(first, secondTenant, 'shared')).toBe(22)
      expect((await runMigrations(installation, { plugins })).plugins[first]).toEqual({ applied: [], skipped: ['kernel:kv-v1'] })
      throw rollback
    })).rejects.toBe(rollback)
  })
})

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('allows one atomic claim per live plugin key across independent transactions', async () => {
  await withTestDatabase(async ({ pool }) => {
    const id = 'kv-claim-fixture'
    const packageDirectory = fileURLToPath(new URL('../', import.meta.url))
    await runMigrations(pool, { plugins: [{ packageDirectory, manifest: { id, version: '1.0.0', dependsOn: {}, permissions: ['storage:own'] } }] })
    const database: DatabasePools = {
      withTenant(tenantId, run) {
        return pool.transaction(async tx => {
          await tx.query('SET LOCAL ROLE wrongform_app')
          await tx.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId])
          return run(tx)
        })
      },
      async withPlatform() { throw new Error('Expected tenant KV') },
      async close() {},
    }
    const kv = new PluginKv(database)
    const tenantId = newId('tnt')
    const secondTenant = newId('tnt')
    const key = 'single-use'
    const claims = await Promise.all([
      kv.setIfAbsent(id, tenantId, key, 'first', 600),
      kv.setIfAbsent(id, tenantId, key, 'second', 600),
    ])
    expect(claims.filter(Boolean)).toHaveLength(1)
    expect(await kv.get(id, tenantId, key)).toBe(claims[0] ? 'first' : 'second')
    expect(await kv.setIfAbsent(id, secondTenant, key, null)).toBe(true)
    expect(await kv.setIfAbsent(id, secondTenant, key, 'second tenant')).toBe(false)
    await pool.query(`UPDATE plugin_kv_claim_fixture.kv SET expires_at = now() - interval '1 second'
      WHERE tenant_id = $1 AND key = $2`, [tenantId, key])
    expect(await kv.setIfAbsent(id, tenantId, key, 'renewed', 600)).toBe(true)
    expect(await kv.get(id, tenantId, key)).toBe('renewed')
  })
})
