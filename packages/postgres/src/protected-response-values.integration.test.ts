import { createIdentitySessions, createWrongformKernel, emptySchema, newId, ResponseKeyRing, runCoreMigrations, TenantResponseKeyStore } from '@wrongform/kernel'
import type { SqlExecutor } from '@wrongform/kernel'
import { createHttpApp, createProtectedResponseValues, createSessionAuthenticator, createSubmissionDetailRoute } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('stores protected values atomically, enforces detail permissions and audits sensitive reads', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const masterKey = Buffer.alloc(32, 54)
    const { database, tenantId, formId, roleId, cookie } = await seedRealtimeForm(pool, masterKey)
    const protector = createProtectedResponseValues(new TenantResponseKeyStore(new ResponseKeyRing(1, [{ version: 1, key: masterKey }])))
    const versionId = newId('fv')
    const submissionId = newId('sub')
    const address = { tenantId, submissionId }
    const original = emptySchema('en')
    const page = original.pages[0] ?? expect.unreachable('Expected a page')
    const base = { typeVersion: 1, props: {}, layout: { span: 12 }, kind: 'field', type: 'core-fields/text' } as const
    const publication: ReturnType<typeof emptySchema> = {
      ...original,
      pages: [{ ...page, children: ['nd_A', 'nd_B', 'nd_C', 'nd_D'] }],
      nodes: {
        nd_A: { ...base, id: 'nd_A', key: 'note' },
        nd_B: { ...base, id: 'nd_B', key: 'identifier', type: 'core-fields/email', sensitive: true },
        nd_C: { ...base, id: 'nd_C', key: 'evidence', type: 'core-fields/file', sensitive: true },
        nd_D: { ...base, id: 'nd_D', key: 'attachment', type: 'core-fields/file' },
      },
    }
    await pool.query(`
      INSERT INTO core.form_versions (id, tenant_id, form_id, version, schema, schema_hash, plugin_lock, draft_rev, published_by)
      VALUES ($1,$2,$3,1,$4::jsonb,'fixture','{}',0,'test')
    `, [versionId, tenantId, formId, publication])
    await pool.query("UPDATE core.forms SET current_version_id = $3, status = 'published' WHERE tenant_id = $1 AND id = $2", [tenantId, formId, versionId])

    const publicFile = { fileId: newId('fil'), name: 'public.txt', mime: 'text/plain', size: 12 }
    const privateFile = { fileId: newId('fil'), name: 'private.txt', mime: 'text/plain', size: 24 }
    const respondent = {
      note: 'Visible note', identifier: 'private@example.test', evidence: [privateFile], attachment: [publicFile],
    }
    const save = async (tx: SqlExecutor) => {
      const sealed = await protector.seal(tx, address, publication, respondent)
      await tx.query(`
        INSERT INTO core.submissions (id, tenant_id, form_id, form_version_id, number, values, encrypted_values, key_version, meta)
        VALUES ($1,$2,$3,$4,1,$5::jsonb,$6::bytea,$7,'{}')
      `, [submissionId, tenantId, formId, versionId, sealed.values, sealed.encryptedValues, sealed.keyVersion])
      return sealed
    }
    await expect(database.withTenant(tenantId, async tx => {
      await save(tx)
      throw new Error('Cancel protected submission')
    })).rejects.toThrow('Cancel protected submission')
    expect(await pool.query('SELECT id FROM core.submissions WHERE tenant_id = $1', [tenantId])).toEqual([])
    expect(await pool.query('SELECT version FROM core.encryption_keys WHERE tenant_id = $1', [tenantId])).toEqual([])

    const result = await database.withTenant(tenantId, save)
    expect(result.eventValues).toEqual({ note: 'Visible note', attachment: [publicFile], identifier: '[encrypted]', evidence: '[encrypted]' })
    const [persisted] = await pool.query(`
      SELECT values, encrypted_values AS "encryptedValues", key_version AS "keyVersion"
      FROM core.submissions WHERE tenant_id = $1 AND id = $2
    `, [tenantId, submissionId])
    expect(persisted).toEqual({ values: { note: 'Visible note', attachment: [publicFile] }, encryptedValues: result.encryptedValues, keyVersion: 1 })
    expect(Buffer.from(result.encryptedValues ?? []).includes(Buffer.from(respondent.identifier))).toBe(false)
    await expect(database.withTenant(tenantId, tx => protector.open(tx, address, publication, result))).resolves.toEqual(respondent)
    await expect(database.withTenant(tenantId, tx => protector.open(tx, { ...address, submissionId: newId('sub') }, publication, result)))
      .rejects.toMatchObject({ code: 'encryption.invalid_ciphertext' })
    await expect(database.withTenant(tenantId, tx => protector.open(tx, { ...address, tenantId: newId('tnt') }, publication, result)))
      .rejects.toMatchObject({ code: 'encryption.key_unavailable' })
    const legacy = { values: respondent, encryptedValues: null, keyVersion: null }
    await expect(database.withTenant(tenantId, tx => protector.open(tx, address, publication, legacy))).resolves.toEqual(respondent)
    const legacyId = newId('sub')
    await pool.query(`
      INSERT INTO core.submissions (id, tenant_id, form_id, form_version_id, number, values, meta, respondent_email)
      VALUES ($1,$2,$3,$4,2,$5::jsonb,'{}',$6)
    `, [legacyId, tenantId, formId, versionId, legacy.values, respondent.identifier])
    for (const file of [publicFile, privateFile]) {
      await pool.query(`
        INSERT INTO core.files (id, tenant_id, adapter, storage_key, name, mime, size, status, owner_type, owner_id)
        VALUES ($1,$2,'test',$3,$4,$5,$6,'clean','submission',$7)
      `, [file.fileId, tenantId, `t/${tenantId}/2026/12/${file.fileId}`, file.name, file.mime, file.size, submissionId])
      await pool.query(`
        INSERT INTO core.submission_events (id, tenant_id, submission_id, type, actor, data)
        VALUES ($1,$2,$3,'file_rejected','{"type":"system","id":null}',$4::jsonb)
      `, [newId('evt'), tenantId, submissionId, { fileId: file.fileId }])
    }

    await pool.query("UPDATE core.roles SET permissions = array_append(permissions, 'submissions:read') WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
    const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} } })
    try {
      const authorization = kernel.authorization ?? expect.unreachable('Expected fixture authorization')
      const sessions = createIdentitySessions(database, { masterKey })
      const app = createHttpApp({
        version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions, resolvePermissions: authorization.resolvePermissions }) },
        routes: [createSubmissionDetailRoute(kernel, protector)],
      })
      const read = (id: string) => app.fetch(new Request('http://127.0.0.1/api/v1/submissions/' + id, { headers: { cookie } }))
      const audit = () => pool.query(`
        SELECT action, subject_id AS "subjectId", data FROM core.audit_log
        WHERE tenant_id = $1 AND action = 'submission.sensitive_read' ORDER BY seq
      `, [tenantId])
      for (const id of [submissionId, legacyId]) {
        const response = await read(id)
        expect(response.status, await response.clone().text()).toBe(200)
        expect(response.headers.get('cache-control')).toBe('no-store')
        const body: unknown = await response.json()
        expect(body).toMatchObject({
          values: { note: respondent.note, identifier: '••••', evidence: '••••', attachment: [publicFile] },
          files: id === submissionId ? [{ ...publicFile, status: 'clean' }] : [],
          respondentEmail: null, sensitiveValuesHidden: true,
        })
        expect(JSON.stringify(body)).not.toContain(respondent.identifier)
        expect(JSON.stringify(body)).not.toContain(privateFile.fileId)
        if (id === submissionId) expect(body).toHaveProperty('events', expect.arrayContaining([
          expect.objectContaining({ type: 'file_rejected', data: {} }),
          expect.objectContaining({ type: 'file_rejected', data: { fileId: publicFile.fileId } }),
        ]))
        expect(body).not.toHaveProperty('encryptedValues')
        expect(body).not.toHaveProperty('keyVersion')
      }
      expect(await audit()).toEqual([])
      await pool.query("UPDATE core.roles SET permissions = array_append(permissions, 'submissions:read_sensitive') WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
      for (const id of [submissionId, legacyId]) {
        const response = await read(id)
        expect(response.status).toBe(200)
        const body: unknown = await response.json()
        expect(body).toMatchObject({ values: respondent, sensitiveValuesHidden: false })
        if (id === submissionId) expect(body).toHaveProperty('files', expect.arrayContaining([expect.objectContaining(privateFile)]))
      }
      expect(await audit()).toEqual([submissionId, legacyId].map(subjectId => ({ action: 'submission.sensitive_read', subjectId, data: {} })))
    } finally { await kernel.stop() }
  })
})
