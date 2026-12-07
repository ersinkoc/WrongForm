import { v } from '@oxog/vld'
import { emptySchema, newId, runCoreMigrations } from '@wrongform/kernel'
import { readSubmissionDocumentSource } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('reads only a current clean extraction source within the response tenant and workspace', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const { database, tenantId, formId } = await seedRealtimeForm(pool, Buffer.alloc(32, 219))
    const [workspace] = await pool.query('SELECT workspace_id AS "workspaceId" FROM core.forms WHERE tenant_id = $1 AND id = $2', [tenantId, formId])
    const { workspaceId } = v.object({ workspaceId: v.string() }).parse(workspace)
    const versionId = newId('fv')
    const submissionId = newId('sub')
    const detached = newId('fil')
    const fileId = newId('fil')
    const sha256 = 'a'.repeat(64)
    const name = 'invoice.pdf'
    const mime = 'application/pdf'
    const size = 187
    await pool.query(`INSERT INTO core.form_versions (id,tenant_id,form_id,version,schema,schema_hash,plugin_lock,draft_rev,published_by)
      VALUES ($1,$2,$3,1,$4::jsonb,'current','{}',0,'fixture')`, [versionId, tenantId, formId, emptySchema('en')])
    await pool.query(`INSERT INTO core.submissions (id,tenant_id,form_id,form_version_id,number,"values",meta)
      VALUES ($1,$2,$3,$4,1,$5::jsonb,'{}')`, [submissionId, tenantId, formId, versionId, { invoice: [{ fileId, name, mime, size }] }])
    const storageKey = `t/${tenantId}/2026/12/${fileId}`
    for (const [id, key] of [[fileId, storageKey], [detached, `t/${tenantId}/2026/12/${detached}`]] as const) {
      await pool.query(`INSERT INTO core.files (id,tenant_id,adapter,storage_key,name,mime,size,sha256,status,owner_type,owner_id)
        VALUES ($1,$2,'local',$3,$4,$5,$6,$7,'clean','submission',$8)`, [id, tenantId, key, name, mime, size, sha256, submissionId])
    }
    const scope = { tenantId, workspaceId, formId, submissionId, versionId, revision: '1' }
    const read = (next = scope, field = 'invoice', attachment = fileId, executorTenant = tenantId) =>
      database.withTenant(executorTenant, tx => readSubmissionDocumentSource(tx, next, field, attachment))
    await expect(read()).resolves.toEqual({ fileId, name, mime, size, sha256, storageKey, adapter: 'local', status: 'clean' })
    for (const request of [{ ...scope, workspaceId: newId('ws') }, { ...scope, versionId: newId('fv') }, { ...scope, revision: '2' }]) {
      await expect(read(request)).rejects.toMatchObject({ code: 'documents.not_found' })
    }
    await expect(read(scope, 'invoice', fileId, newId('tnt'))).rejects.toMatchObject({ code: 'documents.not_found' })
    await expect(read(scope, 'invoice', detached)).rejects.toMatchObject({ code: 'documents.not_found' })
    await expect(read(scope, 'other')).rejects.toMatchObject({ code: 'documents.not_found' })
    await pool.query(`UPDATE core.files SET status = 'quarantined' WHERE tenant_id = $1 AND id = $2`, [tenantId, fileId])
    await expect(read()).rejects.toMatchObject({ code: 'documents.not_found' })
    await pool.query(`UPDATE core.files SET status = 'clean' WHERE tenant_id = $1 AND id = $2`, [tenantId, fileId])
    await pool.query('UPDATE core.submissions SET anonymized_at = clock_timestamp() WHERE tenant_id = $1 AND id = $2', [tenantId, submissionId])
    await expect(read()).rejects.toMatchObject({ code: 'documents.not_found' })
  })
})
