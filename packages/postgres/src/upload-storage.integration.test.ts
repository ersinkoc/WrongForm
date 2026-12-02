import { emptySchema, newId, runCoreMigrations } from '@wrongform/kernel'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('keeps files and upload offsets within the owning tenant and respondent session', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const { database, tenantId, formId } = await seedRealtimeForm(pool, Buffer.alloc(32, 145))
    const otherTenant = newId('tnt')
    const versionId = newId('fv')
    const sessionId = newId('rs')
    const otherSession = newId('rs')
    await pool.query("INSERT INTO core.tenants (id, slug, name, status, plan_id) VALUES ($1,'other-storage','Other storage','active','realtime-test')", [otherTenant])
    await pool.query(`INSERT INTO core.form_versions (id, tenant_id, form_id, version, schema, schema_hash, plugin_lock, draft_rev, published_by)
      VALUES ($1,$2,$3,1,$4::jsonb,'fixture','{}',0,'test')`, [versionId, tenantId, formId, emptySchema('tr')])
    await pool.query(`INSERT INTO core.respondent_sessions (id, tenant_id, form_id, form_version_id, link_id, token_hash, now_anchor, locale, expires_at)
      SELECT id,$1,$2,$3,$4,md5(id) || md5(id),now(),'tr',now() + interval '1 day' FROM unnest($5::text[]) AS id`,
    [tenantId, formId, versionId, 'lnk_public_' + formId, [sessionId, otherSession]])
    const fileId = newId('fil')
    const strangerFile = newId('fil')
    const uploadId = newId('upl')
    const storageKey = `t/${tenantId}/2030/01/${fileId}`
    const respondentFile = (tenant: string, id: string, key: string, session: string, owner = session) => database.withTenant(tenant,
      tx => tx.query(`INSERT INTO core.files (id, tenant_id, adapter, storage_key, name, mime, size, status, owner_type, owner_id, respondent_session_id)
        VALUES ($1,$2,'local',$3,'notes.txt','text/plain',5,'uploading','respondent_session',$4,$5)`, [id, tenant, key, owner, session]),
    )
    const makeUpload = (tenant: string, file: string, owner: { session?: string; user?: string }, length = 5, offset = 0, id = newId('upl')) =>
      database.withTenant(tenant, tx => tx.query(`INSERT INTO core.uploads (id, tenant_id, file_id, length, offset_bytes, owner_session_id, owner_user_id, metadata, expires_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,'{}',now() + interval '1 day')`,
      [id, tenant, file, length, offset, owner.session ?? null, owner.user ?? null]))
    await expect(respondentFile(tenantId, fileId, `t/${otherTenant}/2030/01/${fileId}`, sessionId)).rejects.toMatchObject({ code: '23514' })
    await expect(respondentFile(tenantId, fileId, storageKey, sessionId, otherSession)).rejects.toMatchObject({ code: '23514' })
    await expect(respondentFile(otherTenant, fileId, `t/${otherTenant}/2030/01/${fileId}`, sessionId)).rejects.toMatchObject({ code: '23503' })
    await respondentFile(tenantId, fileId, storageKey, sessionId)
    await database.withTenant(otherTenant, tx => tx.query(`INSERT INTO core.files
      (id, tenant_id, adapter, storage_key, name, mime, size, status, owner_type, owner_id)
      VALUES ($1,$2,'local',$3,'mark.png','image/png',5,'clean','theme','brand')`,
    [strangerFile, otherTenant, `t/${otherTenant}/2030/01/${strangerFile}`]))
    await expect(makeUpload(tenantId, strangerFile, { user: newId('usr') })).rejects.toMatchObject({ code: '23503' })
    await expect(makeUpload(otherTenant, fileId, { session: sessionId })).rejects.toMatchObject({ code: '23503' })
    await expect(makeUpload(tenantId, fileId, { session: otherSession })).rejects.toMatchObject({ code: '23503' })
    await expect(makeUpload(tenantId, fileId, {})).rejects.toMatchObject({ code: '23514' })
    await expect(makeUpload(tenantId, fileId, { session: sessionId, user: newId('usr') })).rejects.toMatchObject({ code: '23514' })
    await expect(makeUpload(tenantId, fileId, { session: sessionId }, 2_147_483_649)).rejects.toMatchObject({ code: '23514' })
    await expect(makeUpload(tenantId, fileId, { session: sessionId }, 5, 6)).rejects.toMatchObject({ code: '23514' })
    await makeUpload(tenantId, fileId, { session: sessionId }, 2_147_483_648, 0, uploadId)
    await expect(makeUpload(tenantId, fileId, { session: sessionId })).rejects.toMatchObject({ code: '23505' })
    await database.withTenant(tenantId, async tx => {
      await tx.query('UPDATE core.uploads SET offset_bytes = $3 WHERE tenant_id = $1 AND id = $2', [tenantId, uploadId, 512])
      expect(await tx.query('SELECT file_id, offset_bytes::int AS offset FROM core.uploads WHERE tenant_id = $1 AND id = $2', [tenantId, uploadId]))
        .toEqual([{ file_id: fileId, offset: 512 }])
      expect(await tx.query('SELECT id FROM core.files WHERE id = $1', [strangerFile])).toEqual([])
    })
    await database.withTenant(otherTenant, async tx => {
      expect(await tx.query('SELECT id FROM core.files WHERE id = $1', [fileId])).toEqual([])
      expect(await tx.query('SELECT id FROM core.uploads WHERE id = $1', [uploadId])).toEqual([])
      expect(await tx.query('UPDATE core.uploads SET offset_bytes = 12 WHERE id = $1 RETURNING id', [uploadId])).toEqual([])
    })
    await expect(database.withTenant(tenantId, tx => tx.query("UPDATE core.files SET owner_id = 'other-owner' WHERE tenant_id = $1 AND id = $2", [tenantId, fileId])))
      .rejects.toMatchObject({ code: '42501' })
    await expect(database.withTenant(tenantId, tx => tx.query('DELETE FROM core.uploads WHERE tenant_id = $1 AND id = $2', [tenantId, uploadId])))
      .rejects.toMatchObject({ code: '42501' })
  })
})
