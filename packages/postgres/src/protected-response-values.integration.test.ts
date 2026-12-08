import { createIdentitySessions, createWrongformKernel, emptySchema, newId, ResponseKeyRing, runCoreMigrations, TenantResponseKeyStore } from '@wrongform/kernel'
import type { SqlExecutor } from '@wrongform/kernel'
import { createHttpApp, createProtectedResponseValues, createSessionAuthenticator, createSubmissionDetailRoute, rewriteProtectedResponseBatch, startResponseKeyMaintenance } from '@wrongform/server'
import { expect, test, vi } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { PostgresJobQueue } from './pg-boss.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('stores protected values atomically, enforces detail permissions and audits sensitive reads', async () => {
  await withTestDatabase(async ({ pool, url }) => {
    await runCoreMigrations(pool)
    const masterKey = Buffer.alloc(32, 54)
    const { database, tenantId, formId, roleId, cookie } = await seedRealtimeForm(pool, masterKey)
    const keys = new TenantResponseKeyStore(new ResponseKeyRing(1, [{ version: 1, key: masterKey }]))
    const protector = createProtectedResponseValues(keys)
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

    await database.withTenant(tenantId, async tx => {
      const { version, key } = await keys.rotate(tx, tenantId)
      key.fill(0)
      expect(version).toBe(2)
    })
    await expect(database.withTenant(newId('tnt'), tx => tx.query(`
      SELECT core.rewrite_submission_envelope($1, $2, 1, 2, $3::bytea) AS rewritten
    `, [tenantId, submissionId, result.encryptedValues]))).resolves.toEqual([{ rewritten: false }])
    await expect(database.withTenant(tenantId, tx => tx.query(`
      SELECT core.rewrite_submission_envelope($1, $2, 1, 3, $3::bytea) AS rewritten
    `, [tenantId, submissionId, result.encryptedValues]))).resolves.toEqual([{ rewritten: false }])
    const rewrite = () => rewriteProtectedResponseBatch(database, keys, tenantId, 1)
    await database.withTenant(tenantId, async tx => {
      await tx.query('SELECT id FROM core.submissions WHERE tenant_id = $1 AND id = $2 FOR UPDATE', [tenantId, submissionId])
      await expect(rewrite()).resolves.toBe(0)
    })
    await expect(rewrite()).resolves.toBe(1)
    await expect(rewrite()).resolves.toBe(0)
    const [rewritten] = await pool.query(`
      SELECT values, encrypted_values AS "encryptedValues", key_version AS "keyVersion"
      FROM core.submissions WHERE tenant_id = $1 AND id = $2
    `, [tenantId, submissionId])
    expect(rewritten).toMatchObject({ values: result.values, keyVersion: 2 })
    expect(rewritten?.encryptedValues).not.toEqual(result.encryptedValues)
    const revisions = () => pool.query(`
      SELECT revision::int, content_revision::int FROM core.submissions WHERE tenant_id = $1 AND id = $2
    `, [tenantId, submissionId])
    expect(await revisions()).toEqual([{ revision: 1, content_revision: 1 }])
    expect(await pool.query(`
      SELECT data FROM core.audit_log WHERE tenant_id = $1 AND action = 'submission.encryption_rewritten'
    `, [tenantId])).toEqual([{ data: { submissionIds: [submissionId], keyVersion: 2 } }])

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
      await database.withTenant(tenantId, async tx => {
        const { key } = await keys.rotate(tx, tenantId)
        key.fill(0)
      })
      const queue = new PostgresJobQueue(url, () => {})
      try {
        await queue.start()
        const report = vi.fn()
        const stop = await startResponseKeyMaintenance(queue, database, keys, report)
        try {
          const workerName = 'core.submission.rewrite-encryption'
          expect(await pool.query('SELECT cron FROM pgboss.schedule WHERE name = $1', [workerName])).toEqual([{ cron: '17 * * * *' }])
          expect(await queue.send(workerName, { kind: 'cron' }, { singletonKey: 'fixture' })).not.toBeNull()
          await vi.waitFor(async () => {
            expect(await pool.query('SELECT key_version FROM core.submissions WHERE tenant_id = $1 AND id = $2', [tenantId, submissionId]))
              .toEqual([{ key_version: 3 }])
          }, { timeout: 8_000, interval: 50 })
          expect(report).not.toHaveBeenCalled()
          expect(await revisions()).toEqual([{ revision: 1, content_revision: 1 }])
          await database.withTenant(tenantId, tx => tx.query(`
            UPDATE core.submissions SET "values" = "values" || '{"fixture_note":"changed"}'::jsonb
            WHERE tenant_id = $1 AND id = $2
          `, [tenantId, submissionId]))
          expect(await revisions()).toEqual([{ revision: 2, content_revision: 2 }])
        } finally { await stop() }
      } finally { await queue.close() }
      const damagedId = newId('sub')
      await pool.query(`
        INSERT INTO core.submissions (id, tenant_id, form_id, form_version_id, number, values, encrypted_values, key_version, meta)
        VALUES ($1,$2,$3,$4,3,'{}',$5::bytea,3,'{}')
      `, [damagedId, tenantId, formId, versionId, result.encryptedValues])
      await database.withTenant(tenantId, async tx => {
        const { key } = await keys.rotate(tx, tenantId)
        key.fill(0)
      })
      await expect(rewriteProtectedResponseBatch(database, keys, tenantId, 2))
        .rejects.toMatchObject({ code: 'encryption.invalid_ciphertext' })
      expect(await pool.query(`
        SELECT key_version FROM core.submissions WHERE tenant_id = $1 AND id IN ($2, $3) ORDER BY id
      `, [tenantId, submissionId, damagedId])).toEqual([{ key_version: 3 }, { key_version: 3 }])
    } finally { await kernel.stop() }
  })
})
