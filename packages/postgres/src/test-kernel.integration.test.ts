import { newId } from '@wrongform/kernel'
import { createTestKernel } from '@wrongform/testing'
import { expect, test } from 'vitest'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('boots a test plugin on PostgreSQL and scopes its migrated KV table', async () => {
  await withTestDatabase(async ({ pool }) => {
    const tenant = newId('tnt')
    const other = newId('tnt')
    let read: (() => Promise<unknown>) | undefined
    let save: ((value: string) => Promise<void>) | undefined
    const kernel = await createTestKernel({
      db: 'postgres',
      postgres: {
        installationPool: pool,
        database: {
          withTenant(tenantId, run) {
            return pool.transaction(async tx => {
              await tx.query('SET LOCAL ROLE wrongform_app')
              await tx.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId])
              return run(tx)
            })
          },
          async withPlatform() { throw new Error('Expected tenant KV operations') },
          close: () => pool.close(),
        },
      },
      plugins: [{
        manifest: {
          id: 'integration-test-kernel', version: '1.0.0', engine: '*', author: 'Fixture', license: 'MIT', trust: 'platform',
          displayName: { en: 'Test kernel' }, description: { en: 'PostgreSQL fixture' },
          entries: { server: './server.ts' }, permissions: ['storage:own'],
        },
        options: { entries: { server(ctx) {
          read = () => ctx.kv.get('value')
          save = value => ctx.kv.set('value', value)
        } } },
      }],
    })
    try {
      expect(kernel.plugins.status('integration-test-kernel')).toEqual({ state: 'ready' })
      await kernel.runForTenant(tenant, () => save?.('tenant value'))
      expect(await kernel.runForTenant(tenant, () => read?.())).toBe('tenant value')
      expect(await kernel.runForTenant(other, () => read?.())).toBeNull()
      expect(await pool.query(`SELECT name FROM core.schema_migrations WHERE owner = 'integration-test-kernel'`))
        .toEqual([{ name: 'kernel:kv-v1' }])
    } finally {
      await kernel.stop()
    }
    expect(await pool.query('SELECT 1 AS open')).toEqual([{ open: 1 }])
  })
})
