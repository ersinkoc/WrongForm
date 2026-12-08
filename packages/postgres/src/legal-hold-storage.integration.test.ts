import { emptySchema, newId, runCoreMigrations } from '@wrongform/kernel'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('stores organization-scoped holds and retains each release without allowing later changes', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const { database, tenantId, formId } = await seedRealtimeForm(pool, Buffer.alloc(32, 54))
    const [manager] = await pool.query("SELECT id FROM core.users WHERE email = 'editor@example.test'")
    const actor = typeof manager?.id === 'string' ? manager.id : expect.unreachable('Expected a manager')
    const other = newId('tnt')
    const version = newId('fv')
    const submission = newId('sub')
    await pool.query("INSERT INTO core.tenants (id,slug,name,status,plan_id) VALUES ($1,'other-company','Other company','active','realtime-test')", [other])
    await pool.query(`
      INSERT INTO core.form_versions (id,tenant_id,form_id,version,schema,schema_hash,plugin_lock,draft_rev,published_by)
      VALUES ($1,$2,$3,1,$4::jsonb,'hold-fixture','{}',0,$5)
    `, [version, tenantId, formId, emptySchema('en'), actor])
    await pool.query(`
      INSERT INTO core.submissions (id,tenant_id,form_id,form_version_id,number,values,meta)
      VALUES ($1,$2,$3,$4,1,'{}','{}')
    `, [submission, tenantId, formId, version])

    const hold = (tenant: string, type: 'form' | 'submission', subject: string, id = newId('lhd')) =>
      database.withTenant(tenant, tx => tx.query(`
        INSERT INTO core.legal_holds (id, tenant_id, subject_type, subject_id, reason, created_by)
        VALUES ($1,$2,$3,$4,'Case review',$5) RETURNING id
      `, [id, tenant, type, subject, actor]))
    const original = newId('lhd')
    await expect(hold(tenantId, 'form', formId, original)).resolves.toEqual([{ id: original }])
    await expect(hold(tenantId, 'submission', submission)).resolves.toMatchObject([{ id: expect.any(String) }])
    await expect(hold(tenantId, 'form', formId)).rejects.toMatchObject({ code: '23505' })
    await expect(hold(tenantId, 'submission', newId('sub'))).rejects.toMatchObject({ code: '23503' })
    await expect(hold(other, 'form', formId)).rejects.toMatchObject({ code: '23503' })
    await expect(hold(other, 'submission', submission)).rejects.toMatchObject({ code: '23503' })
    await expect(database.withTenant(other, tx => tx.query('SELECT id FROM core.legal_holds WHERE tenant_id = $1', [tenantId]))).resolves.toEqual([])

    const release = () => database.withTenant(tenantId, tx => tx.query(`
      UPDATE core.legal_holds SET released_at = clock_timestamp(), released_by = $3 WHERE tenant_id = $1 AND id = $2 RETURNING id
    `, [tenantId, original, actor]))
    await expect(release()).resolves.toEqual([{ id: original }])
    const replacement = newId('lhd')
    await expect(hold(tenantId, 'form', formId, replacement)).resolves.toEqual([{ id: replacement }])
    await expect(release()).rejects.toMatchObject({ code: '23514' })
    await expect(database.withTenant(tenantId, tx => tx.query('DELETE FROM core.legal_holds WHERE tenant_id = $1 AND id = $2', [tenantId, original])))
      .rejects.toMatchObject({ code: '42501' })
    expect(await pool.query('SELECT id,released_by FROM core.legal_holds WHERE tenant_id = $1 AND subject_id = $2 ORDER BY created_at', [tenantId, formId]))
      .toEqual([{ id: original, released_by: actor }, { id: replacement, released_by: null }])
  })
})
