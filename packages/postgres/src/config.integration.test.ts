import { v } from '@oxog/vld'
import { newId, parsePluginManifest, PluginConfigurations, runCoreMigrations } from '@wrongform/kernel'
import type { DatabasePools } from '@wrongform/kernel'
import { expect, test } from 'vitest'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('enforces tenant config validation and preserves stored overrides', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const owner = 'demo-plugin'
    const first = newId('tnt')
    const second = newId('tnt')
    await pool.query(`INSERT INTO core.plugin_installations (plugin_id, version, trust, manifest, status)
      VALUES ($1, '1.0.0', 'platform', '{}', 'installed')`, [owner])
    await pool.query('INSERT INTO core.tenant_plugins (tenant_id, plugin_id, enabled) VALUES ($1, $2, true)', [first, owner])
    const database: DatabasePools = {
      withTenant(tenantId, run) {
        return pool.transaction(async tx => {
          await tx.query('SET LOCAL ROLE wrongform_app')
          await tx.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId])
          return run(tx)
        })
      },
      async withPlatform() { throw new Error('Expected tenant-scoped configuration') },
      close: () => pool.close(),
    }
    const configurations = new PluginConfigurations({ [owner]: { label: 'base' } }, database)
    const workerConfigurations = new PluginConfigurations({ [owner]: { label: 'base' } }, database)
    const manifest = parsePluginManifest({
      id: owner, version: '1.0.0', engine: '*', trust: 'platform', author: 'WrongForm', license: 'MIT',
      displayName: { en: owner }, description: { en: 'Fixture' }, entries: {}, integrity: {},
      configScope: 'both', config: { type: 'object' },
    })
    const schema = v.strictObject({ label: v.string(), timeout: v.number().positive().default(15) })
    configurations.register(manifest, schema)
    workerConfigurations.register(manifest, schema)
    expect(await configurations.forTenant(owner, first)).toEqual({ label: 'base', timeout: 15 })
    expect(await workerConfigurations.forTenant(owner, first)).toEqual({ label: 'base', timeout: 15 })
    expect(await workerConfigurations.forTenant(owner, second)).toEqual({ label: 'base', timeout: 15 })
    await configurations.putTenant(owner, first, { timeout: 21 })
    await configurations.putTenant(owner, second, { label: 'second' })
    await expect(configurations.putTenant(owner, first, { timeout: -1 })).rejects.toMatchObject({ code: 'validation.plugin_config' })
    expect(await configurations.forTenant(owner, first)).toEqual({ label: 'base', timeout: 21 })
    expect(await configurations.forTenant(owner, second)).toEqual({ label: 'second', timeout: 15 })
    expect(await workerConfigurations.forTenant(owner, first)).toEqual({ label: 'base', timeout: 21 })
    expect(await workerConfigurations.forTenant(owner, second)).toEqual({ label: 'second', timeout: 15 })
    expect(await pool.query('SELECT tenant_id, enabled, config FROM core.tenant_plugins WHERE plugin_id = $1', [owner]))
      .toEqual(expect.arrayContaining([
        { tenant_id: first, enabled: true, config: { timeout: 21 } },
        { tenant_id: second, enabled: false, config: { label: 'second' } },
      ]))
  })
}, 15_000)
