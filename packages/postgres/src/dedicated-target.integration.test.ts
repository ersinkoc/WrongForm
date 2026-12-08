import { copyFile, mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { newId, runCoreMigrations } from '@wrongform/kernel'
import { expect, test } from 'vitest'
import { identityDatabase } from './identity-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const migrations = fileURLToPath(new URL('../../kernel/migrations/', import.meta.url))
const targetMigration = '0165_tenant_database_target.sql'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('keeps old and new tenants on shared storage and reserves dedicated targets for platform operations', async () => {
  await withTestDatabase(async ({ pool }) => {
    const prior = await mkdtemp(join(tmpdir(), 'wrongform-before-tenant-target-'))
    try {
      const earlier = (await readdir(migrations)).filter(file => /^\d{4}_.+\.sql$/u.test(file) && file < targetMigration)
      await Promise.all(earlier.map(file => copyFile(join(migrations, file), join(prior, file))))
      await runCoreMigrations(pool, prior)
    } finally { await rm(prior, { recursive: true, force: true }) }

    const existing = newId('tnt')
    const newer = newId('tnt')
    await pool.query(`INSERT INTO core.plans (id, name, limits) VALUES ('fixture', 'Fixture', '{}')`)
    const create = (id: string, slug: string) => pool.query(`INSERT INTO core.tenants (id, slug, name, plan_id, status)
      VALUES ($1, $2, 'Fixture', 'fixture', 'active')`, [id, slug])
    await create(existing, 'prior-tenant')
    expect(await runCoreMigrations(pool)).toMatchObject({ applied: [targetMigration] })
    await create(newer, 'new-tenant')

    const tenant = identityDatabase(pool)
    const readTarget = (id: string) => tenant.withTenant(id, tx => tx.query('SELECT id, db_target FROM core.tenants'))
    expect(await readTarget(existing)).toEqual([{ id: existing, db_target: 'shared' }])
    expect(await readTarget(newer)).toEqual([{ id: newer, db_target: 'shared' }])
    await expect(tenant.withTenant(existing, tx => tx.query(`UPDATE core.tenants SET db_target = 'dedicated:tenant-a' WHERE id = $1`, [existing])))
      .rejects.toMatchObject({ code: '42501' })
    expect(await tenant.withTenant(existing, tx => tx.query(`UPDATE core.tenants SET name = 'Changed' WHERE id = $1 RETURNING name`, [existing])))
      .toEqual([{ name: 'Changed' }])

    const platform = identityDatabase(pool, ['tenancy'])
    const reserve = (id: string, target: string) => platform.withPlatform('tenancy',
      tx => tx.query(`UPDATE core.tenants SET db_target = $2 WHERE id = $1 RETURNING db_target`, [id, target]))
    await expect(reserve(existing, 'dedicated:NotCanonical')).rejects.toMatchObject({ code: '23514' })
    expect(await reserve(existing, 'dedicated:tenant-a')).toEqual([{ db_target: 'dedicated:tenant-a' }])
    await expect(reserve(newer, 'dedicated:tenant-a')).rejects.toMatchObject({ code: '23505' })
    expect(await readTarget(existing)).toEqual([{ id: existing, db_target: 'dedicated:tenant-a' }])
    expect(await readTarget(newer)).toEqual([{ id: newer, db_target: 'shared' }])
  })
}, 20_000)
