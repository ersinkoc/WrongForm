import { copyFile, mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { newId, runCoreMigrations } from '@wrongform/kernel'
import type { SqlExecutor } from '@wrongform/kernel'
import { expect, test } from 'vitest'
import { identityDatabase } from './identity-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const migration = '0193_file_storage_usage.sql'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('backfills and maintains retained file usage across tenant transactions', async () => {
  const baseline = await mkdtemp(join(tmpdir(), 'wrongform-before-file-storage-'))
  try {
    const installed = new URL('../../kernel/migrations/', import.meta.url)
    const earlier = (await readdir(installed)).filter(name => /^\d{4}_.+\.sql$/u.test(name) && name < migration)
    await Promise.all(earlier.map(name => copyFile(new URL(name, installed), join(baseline, name))))
    await withTestDatabase(async ({ pool }) => {
      await runCoreMigrations(pool, baseline)
      const tenant = newId('tnt')
      const other = newId('tnt')
      await pool.query("INSERT INTO core.plans (id, name, limits) VALUES ('storage-test', 'Storage test', '{}')")
      await pool.query(`INSERT INTO core.tenants (id, slug, name, plan_id, status) VALUES
        ($1,'storage-test','Storage test','storage-test','active'), ($2,'other-storage','Other tenant','storage-test','active')`, [tenant, other])
      async function add(tx: SqlExecutor, status: string, size: number, owner = tenant) {
        const id = newId('fil')
        await tx.query(`INSERT INTO core.files (id, tenant_id, adapter, storage_key, name, mime, size, status, owner_type, owner_id)
          VALUES ($1,$2,'local',$3,'Fixture','application/octet-stream',$4,$5,'theme','fixture')`, [id, owner, `t/${owner}/2026/12/${id}`, size, status])
        return id
      }
      const clean = await add(pool, 'clean', 10)
      const quarantined = await add(pool, 'quarantined', 20)
      const uploading = await add(pool, 'uploading', 90)
      await add(pool, 'rejected', 50)
      await add(pool, 'deleted', 15)
      await add(pool, 'clean', 70, other)
      await copyFile(new URL(migration, installed), join(baseline, migration))
      expect((await runCoreMigrations(pool, baseline)).applied).toEqual([migration])

      const database = identityDatabase(pool)
      const read = (scope = tenant) => database.withTenant(scope, tx => tx.query('SELECT tenant_id, retained_bytes::text AS bytes FROM core.file_storage_usage'))
      const usage = (bytes: number) => [{ tenant_id: tenant, bytes: String(bytes) }]
      expect(await read()).toEqual(usage(30))
      expect(await read(other)).toEqual([{ tenant_id: other, bytes: '70' }])
      expect(await read(newId('tnt'))).toEqual([])
      await expect(database.withTenant(tenant, tx => tx.query('UPDATE core.file_storage_usage SET retained_bytes = 999 WHERE tenant_id = $1', [tenant])))
        .rejects.toMatchObject({ code: '42501' })

      const finalize = (tx: SqlExecutor) => tx.query("UPDATE core.files SET status = 'quarantined', size = 8 WHERE tenant_id = $1 AND id = $2", [tenant, uploading])
      await expect(database.withTenant(tenant, async tx => {
        await finalize(tx)
        expect(await tx.query('SELECT retained_bytes::int AS bytes FROM core.file_storage_usage WHERE tenant_id = $1', [tenant])).toEqual([{ bytes: 38 }])
        throw new Error('Abort upload completion')
      })).rejects.toThrow('Abort upload completion')
      expect(await read()).toEqual(usage(30))
      await database.withTenant(tenant, finalize)
      await database.withTenant(tenant, tx => tx.query("UPDATE core.files SET status = 'clean' WHERE tenant_id = $1 AND id = $2", [tenant, uploading]))
      expect(await read()).toEqual(usage(38))
      const resize = (size: number) => database.withTenant(tenant, tx => tx.query('UPDATE core.files SET size = $3 WHERE tenant_id = $1 AND id = $2', [tenant, uploading, size]))
      await resize(9)
      expect(await read()).toEqual(usage(39))
      await resize(8)
      await database.withTenant(tenant, tx => tx.query("UPDATE core.files SET status = 'rejected' WHERE tenant_id = $1 AND id = $2", [tenant, quarantined]))
      await pool.query('DELETE FROM core.files WHERE tenant_id = $1 AND id = $2', [tenant, clean])
      expect(await read()).toEqual(usage(8))
      await database.withTenant(tenant, tx => tx.query("UPDATE core.files SET status = 'deleted' WHERE tenant_id = $1 AND id = $2", [tenant, uploading]))
      expect(await read()).toEqual([])
      const retained = await Promise.all([database.withTenant(tenant, tx => add(tx, 'clean', 3)), database.withTenant(tenant, tx => add(tx, 'quarantined', 4))])
      expect(await read()).toEqual(usage(7))
      await Promise.all([
        pool.query('DELETE FROM core.files WHERE tenant_id = $1 AND id = ANY($2::text[])', [tenant, retained]),
        database.withTenant(tenant, tx => add(tx, 'clean', 2)),
      ])
      expect(await read()).toEqual(usage(2))
      expect(await read(other)).toEqual([{ tenant_id: other, bytes: '70' }])
    })
  } finally { await rm(baseline, { recursive: true, force: true }) }
}, 35_000)
