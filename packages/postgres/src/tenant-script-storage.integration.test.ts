import { createHash } from 'node:crypto'
import { emptySchema, newId, runCoreMigrations } from '@wrongform/kernel'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('keeps script source versions immutable, scoped, and fingerprinted in PostgreSQL', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const { database, tenantId, formId } = await seedRealtimeForm(pool, Buffer.alloc(32, 54))
    const other = newId('tnt')
    const user = newId('usr')
    const id = newId('tsc')
    const source = 'export default () => "İstanbul"'
    const hash = createHash('sha256').update(source).digest('hex')
    await pool.query("INSERT INTO core.tenants (id,slug,name,status,plan_id) VALUES ($1,'other-script','Other script','active','realtime-test')", [other])
    await database.withTenant(tenantId, async tx => {
      await tx.query(`INSERT INTO core.tenant_scripts (id,tenant_id,kind,name,created_by) VALUES ($1,$2,'function','city',$3)`,
        [id, tenantId, user])
      await tx.query(`INSERT INTO core.tenant_script_versions (tenant_id,script_id,version,source,source_hash,created_by)
        VALUES ($1,$2,1,$3,$4,$5)`, [tenantId, id, source, hash, user])
      await tx.query(`INSERT INTO core.tenant_script_versions (tenant_id,script_id,version,source,source_hash,created_by)
        VALUES ($1,$2,2,$3,$4,$5)`, [tenantId, id, source + ' ', createHash('sha256').update(source + ' ').digest('hex'), user])
    })
    await expect(database.withTenant(tenantId, tx => tx.query(`
      INSERT INTO core.tenant_script_versions (tenant_id,script_id,version,source,source_hash,created_by)
      VALUES ($1,$2,3,$3,$4,$5)
    `, [tenantId, id, source, '0'.repeat(64), user]))).rejects.toMatchObject({ code: '23514' })
    await expect(database.withTenant(tenantId, tx => tx.query(`
      INSERT INTO core.tenant_scripts (id,tenant_id,kind,name,created_by) VALUES ($1,$2,'function','city',$3)
    `, [newId('tsc'), tenantId, user]))).rejects.toMatchObject({ code: '23505' })
    await expect(database.withTenant(tenantId, tx => tx.query(`
      UPDATE core.tenant_script_versions SET source = 'replacement' WHERE tenant_id = $1 AND script_id = $2
    `, [tenantId, id]))).rejects.toMatchObject({ code: '42501' })
    await expect(database.withTenant(other, tx => tx.query(`
      INSERT INTO core.tenant_script_versions (tenant_id,script_id,version,source,source_hash,created_by)
      VALUES ($1,$2,1,$3,$4,$5)
    `, [other, id, source, hash, user]))).rejects.toMatchObject({ code: '23503' })
    expect(await database.withTenant(other, tx => tx.query('SELECT id FROM core.tenant_scripts WHERE tenant_id = $1', [tenantId]))).toEqual([])
    expect(await database.withTenant(other, tx => tx.query('SELECT version FROM core.tenant_script_versions WHERE tenant_id = $1', [tenantId]))).toEqual([])
    expect(await database.withTenant(tenantId, tx => tx.query(`
      SELECT version, source, source_hash FROM core.tenant_script_versions WHERE tenant_id = $1 AND script_id = $2 ORDER BY version
    `, [tenantId, id]))).toMatchObject([{ version: 1, source, source_hash: hash }, { version: 2, source: source + ' ' }])

    const publication = newId('fv')
    await database.withTenant(tenantId, tx => tx.query(`
      INSERT INTO core.form_versions (id,tenant_id,form_id,version,schema,schema_hash,plugin_lock,draft_rev,published_by)
      VALUES ($1,$2,$3,1,$4::jsonb,'fixture','{}',0,$5)
    `, [publication, tenantId, formId, emptySchema('en'), user]))
    expect(await pool.query('SELECT script_lock FROM core.form_versions WHERE tenant_id = $1 AND id = $2', [tenantId, publication]))
      .toEqual([{ script_lock: {} }])
  })
})
