import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createWrongformKernel, newId, ResponseKeyRing, runCoreMigrations, TenantResponseKeyStore } from '@wrongform/kernel'
import { expect, test } from 'vitest'
import { identityDatabase } from './identity-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const installation = { id: 'kms-local', package: '@wrongform/plugin-kms-local', version: '0.1.1', trust: 'core' } as const

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('reads and rotates persisted response keys through the bundled local KMS provider', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const tenantId = newId('tnt')
    await pool.query("INSERT INTO core.plans (id, name, limits) VALUES ('kms-fixture','Local KMS fixture','{}')")
    await pool.query(`INSERT INTO core.tenants (id, slug, name, status, plan_id)
      VALUES ($1,'kms-fixture','Local KMS fixture','active','kms-fixture')`, [tenantId])
    const database = identityDatabase(pool)
    const directory = await mkdtemp(join(tmpdir(), 'wf-kms-local-'))
    try {
      await mkdir(join(directory, 'node_modules', '@wrongform'), { recursive: true })
      await symlink(fileURLToPath(new URL('../../../plugins/kms-local/', import.meta.url)),
        join(directory, 'node_modules', installation.package), 'junction')
      await writeFile(join(directory, 'wrongform.plugins.lock.json'), JSON.stringify({ version: 1, plugins: {
        [installation.id]: { package: installation.package, version: installation.version, trust: installation.trust, permissions: [] },
      } }))
      const kernel = await createWrongformKernel({ directory, plugins: [installation],
        corePackages: new Map([[installation.id, installation.package]]), hookLogger: { warn() {}, error() {} } })
      try {
        expect(kernel.plugins.status(installation.id)?.state).toBe('ready')
        const provider = kernel.registries.kmsProviders.get('kms-local/local') ?? expect.unreachable('Expected the bundled provider')
        const ring = new ResponseKeyRing(1, [{ version: 1, key: Buffer.alloc(32, 99) }])
        const previous = new TenantResponseKeyStore(ring)
        const current = new TenantResponseKeyStore(ring.withProvider(provider))
        const original = await database.withTenant(tenantId, tx => previous.current(tx, tenantId))
        const opened = await database.withTenant(tenantId, tx => current.current(tx, tenantId))
        expect(opened.version).toBe(original.version)
        expect([...opened.key]).toEqual([...original.key])
        const rotated = await database.withTenant(tenantId, tx => current.rotate(tx, tenantId, original.version))
        const openedByPrevious = await database.withTenant(tenantId, tx => previous.current(tx, tenantId))
        expect(rotated.version).toBe(2)
        expect(openedByPrevious.version).toBe(rotated.version)
        expect([...openedByPrevious.key]).toEqual([...rotated.key])
        expect(await pool.query('SELECT version, kek_ref FROM core.encryption_keys WHERE tenant_id = $1 ORDER BY version', [tenantId]))
          .toEqual([{ version: 1, kek_ref: 'master:v1' }, { version: 2, kek_ref: 'master:v1' }])
      } finally { await kernel.stop() }
    } finally { await rm(directory, { recursive: true, force: true }) }
  })
})
