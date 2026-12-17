import { createHash } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRegistryCatalog, emptySchema, EventCatalog, newId, Outbox, runCoreMigrations } from '@wrongform/kernel'
import type { DatabasePool } from '@wrongform/kernel'
import { createLocalStorage, loadDocumentPrintModel, publishDocumentOutput } from '@wrongform/server'
import { expect, test, vi } from 'vitest'
import { identityDatabase } from './identity-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const databaseEnabled = process.env.WRONGFORM_DATABASE_TESTS === '1'

async function createPublishedForm(pool: DatabasePool, label: string) {
  const tenantId = newId('tnt')
  const workspaceId = newId('ws')
  const formId = newId('frm')
  const versionId = newId('fv')
  const schema = emptySchema('en')
  await pool.query("INSERT INTO core.tenants (id, slug, name, status, plan_id) VALUES ($1,$2,$2,'active','submissions-fixture')", [tenantId, label])
  await pool.query('INSERT INTO core.workspaces (id, tenant_id, name) VALUES ($1,$2,$3)', [workspaceId, tenantId, label])
  await pool.query(`
    INSERT INTO core.forms (id, tenant_id, workspace_id, title, slug, status, draft_schema, created_by)
    VALUES ($1,$2,$3,$4,$4,'draft',$5::jsonb,'fixture')
  `, [formId, tenantId, workspaceId, label, schema])
  await pool.query(`
    INSERT INTO core.form_versions (id, tenant_id, form_id, version, schema, schema_hash, plugin_lock, draft_rev, published_by)
    VALUES ($1,$2,$3,1,$4::jsonb,'fixture','{}',0,'fixture')
  `, [versionId, tenantId, formId, schema])
  await pool.query("UPDATE core.forms SET current_version_id = $3, status = 'published' WHERE tenant_id = $1 AND id = $2", [tenantId, formId, versionId])
  return { tenantId, workspaceId, formId, versionId }
}

test.runIf(databaseEnabled)('keeps form version, number, and submission events inside their tenant', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    await pool.query("INSERT INTO core.plans (id, name, limits) VALUES ('submissions-fixture','Submit fixture','{}')")
    const left = await createPublishedForm(pool, 'submission-left')
    const right = await createPublishedForm(pool, 'submission-right')
    const database = identityDatabase(pool)
    const insert = `
      INSERT INTO core.submissions (id, tenant_id, form_id, form_version_id, number, values, meta)
      VALUES ($1,$2,$3,$4,$5,'{"approved":"yes"}','{"source":"web"}') RETURNING id, status
    `
    const timelines = `
      INSERT INTO core.submission_events (id, tenant_id, submission_id, type, actor, data)
      VALUES ($1,$2,$3,'created','{"type":"respondent"}','{}')
    `
    const leftId = newId('sub')
    const rightId = newId('sub')
    const leftEvent = newId('evt')
    await database.withTenant(left.tenantId, async tx => {
      expect(await tx.query(insert, [leftId, left.tenantId, left.formId, left.versionId, 1])).toEqual([{ id: leftId, status: 'new' }])
      await tx.query(timelines, [leftEvent, left.tenantId, leftId])
    })
    await database.withTenant(right.tenantId, async tx => {
      expect(await tx.query(insert, [rightId, right.tenantId, right.formId, right.versionId, 1])).toEqual([{ id: rightId, status: 'new' }])
      expect(await tx.query('SELECT id FROM core.submissions ORDER BY id')).toEqual([{ id: rightId }])
      expect(await tx.query('SELECT id FROM core.submission_events')).toEqual([])
    })
    await expect(database.withTenant(right.tenantId, tx => tx.query(insert, [newId('sub'), left.tenantId, left.formId, left.versionId, 2])))
      .rejects.toMatchObject({ code: '42501' })
    await expect(database.withTenant(left.tenantId, tx => tx.query(insert, [newId('sub'), left.tenantId, left.formId, left.versionId, 1])))
      .rejects.toMatchObject({ code: '23505', constraint_name: 'submissions_form_id_number_key' })
    await expect(pool.query(insert, [newId('sub'), left.tenantId, left.formId, right.versionId, 2]))
      .rejects.toMatchObject({ code: '23503', constraint_name: 'submissions_version_fkey' })
    await expect(pool.query(timelines, [newId('evt'), right.tenantId, leftId]))
      .rejects.toMatchObject({ code: '23503', constraint_name: 'submission_events_submission_fkey' })
    await expect(database.withTenant(left.tenantId, tx => tx.query("UPDATE core.submission_events SET type = 'edited' WHERE id = $1", [leftEvent])))
      .rejects.toMatchObject({ code: '42501' })
  })
})

test.runIf(databaseEnabled)('serializes one form counter and isolates it from another tenant', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    await pool.query("INSERT INTO core.plans (id, name, limits) VALUES ('submissions-fixture','Submit fixture','{}')")
    const left = await createPublishedForm(pool, 'sequence-left')
    const right = await createPublishedForm(pool, 'sequence-right')
    const database = identityDatabase(pool)
    const next = ({ tenantId, formId }: typeof left) => database.withTenant(tenantId, tx => tx.query(`
      INSERT INTO core.form_submission_counters (tenant_id, form_id, last_number) VALUES ($1,$2,1)
      ON CONFLICT (form_id) DO UPDATE SET last_number = core.form_submission_counters.last_number + 1
      WHERE core.form_submission_counters.tenant_id = EXCLUDED.tenant_id
      RETURNING last_number::float8 AS number
    `, [tenantId, formId]))
    const allocated = (await Promise.all([next(left), next(left), next(left), next(left)])).flat()
    expect(allocated.map(row => row.number).sort()).toEqual([1, 2, 3, 4])
    expect(await next(right)).toEqual([{ number: 1 }])
    const visible = await database.withTenant(right.tenantId, tx => tx.query('SELECT form_id FROM core.form_submission_counters'))
    expect(visible).toEqual([{ form_id: right.formId }])
    await expect(next({ ...left, tenantId: right.tenantId })).rejects.toMatchObject({ code: '42501' })
  })
})

test.runIf(databaseEnabled)('builds a document from the response publication under the application role', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    await pool.query("INSERT INTO core.plans (id, name, limits) VALUES ('submissions-fixture','Submit fixture','{}')")
    const source = await createPublishedForm(pool, 'document-source')
    const other = await createPublishedForm(pool, 'document-other')
    const database = identityDatabase(pool)
    const { tenantId, workspaceId, formId, versionId } = source
    const submissionId = newId('sub')
    await database.withTenant(tenantId, tx => tx.query(`
      INSERT INTO core.submissions (id, tenant_id, form_id, form_version_id, number, values, meta)
      VALUES ($1,$2,$3,$4,1,'{}','{"source":"import","locale":"en"}')
    `, [submissionId, tenantId, formId, versionId]))
    const nextVersion = newId('fv')
    const base = emptySchema('tr')
    await pool.query(`
      INSERT INTO core.form_versions (id, tenant_id, form_id, version, schema, schema_hash, plugin_lock, draft_rev, published_by)
      VALUES ($1,$2,$3,2,$4::jsonb,'fixture-v2','{}',0,'fixture')
    `, [nextVersion, tenantId, formId, { ...base, print: { ...base.print, paper: 'A5' } }])
    await pool.query('UPDATE core.forms SET current_version_id = $3 WHERE tenant_id = $1 AND id = $2', [tenantId, formId, nextVersion])
    const kernel = { registries: createRegistryCatalog(() => new Set()), isCurrentPlugin: () => false }
    const scope = { tenantId, workspaceId, submissionId }
    const read = () => database.withTenant(tenantId, tx => loadDocumentPrintModel(tx, kernel, scope))
    expect(await read()).toMatchObject({ form: { version: 1, locale: 'en' }, options: { paper: 'A4' }, submission: { id: submissionId } })
    await expect(database.withTenant(other.tenantId, tx => loadDocumentPrintModel(tx, kernel, scope)))
      .rejects.toMatchObject({ code: 'submissions.not_found' })
    await expect(database.withTenant(tenantId, tx => loadDocumentPrintModel(tx, kernel, { ...scope, workspaceId: other.workspaceId })))
      .rejects.toMatchObject({ code: 'submissions.not_found' })
    await pool.query('UPDATE core.submissions SET anonymized_at = statement_timestamp() WHERE tenant_id = $1 AND id = $2', [tenantId, submissionId])
    await expect(read()).rejects.toMatchObject({ code: 'submissions.not_found' })
  })
})

test.runIf(databaseEnabled)('publishes the PDF file, response document and event once under concurrent retries', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    await pool.query("INSERT INTO core.plans (id, name, limits) VALUES ('submissions-fixture','Submit fixture','{}')")
    const { tenantId, workspaceId, formId, versionId } = await createPublishedForm(pool, 'document-publication')
    const database = identityDatabase(pool)
    const submissionId = newId('sub')
    const templateId = newId('dt')
    const now = new Date('2026-03-16T08:30:12Z')
    const ids = { documentId: newId('doc'), fileId: newId('fil') }
    const job = { tenantId, workspaceId, submissionId, templateId, templateVersion: 1, revision: '1', requestedAt: now, ...ids }
    await database.withTenant(tenantId, async tx => {
      await tx.query(`INSERT INTO core.submissions (id, tenant_id, form_id, form_version_id, number, values, meta)
        VALUES ($1,$2,$3,$4,1,'{}','{}')`, [submissionId, tenantId, formId, versionId])
      await tx.query(`INSERT INTO core.document_templates (id, tenant_id, form_id, name, kind, current_version)
        VALUES ($1,$2,$3,'Automatic','auto',1)`, [templateId, tenantId, formId])
      await tx.query(`INSERT INTO core.document_template_versions (tenant_id, template_id, version, definition)
        VALUES ($1,$2,1,'{}')`, [tenantId, templateId])
    })
    const outbox = new Outbox(database, new EventCatalog())
    const directory = await mkdtemp(join(tmpdir(), 'wrongform-document-output-'))
    try {
      const driver = createLocalStorage(directory)
      const put = vi.spyOn(driver, 'put')
      const bytes = Buffer.from('%PDF-1.7\nSynthetic fixture\n%%EOF\n')
      const sha256 = createHash('sha256').update(bytes).digest('hex')
      const save = (input: Parameters<typeof publishDocumentOutput>[2] = job, head = driver.head) => outbox.transaction({ tenantId, requestId: ids.documentId, now, actor: { kind: 'system' } },
        tx => publishDocumentOutput(tx, { name: 'local', driver: { ...driver, put, head } }, input, bytes, AbortSignal.timeout(3_000)))
      await expect(save({ ...job, revision: '2' })).rejects.toMatchObject({ code: 'conflict.stale' })
      await expect(save({ ...job, templateVersion: 2 })).rejects.toMatchObject({ code: 'documents.not_found' })
      expect(put).not.toHaveBeenCalled()
      const setLimit = (limit: number) => pool.query(`UPDATE core.plans SET limits = jsonb_build_object('storageBytes', $1::int) WHERE id = 'submissions-fixture'`, [limit])
      await setLimit(bytes.length - 1)
      await expect(save()).rejects.toMatchObject({ code: 'quota.storage' })
      expect(put).not.toHaveBeenCalled()
      await setLimit(bytes.length)
      await expect(save({ ...job, signatureRecordedAt: now.toISOString() }, async () => null)).rejects.toMatchObject({ code: 'document.storage_incomplete' })
      expect(await pool.query('SELECT id FROM core.documents WHERE tenant_id = $1', [tenantId])).toEqual([])
      expect(await pool.query('SELECT id FROM core.files WHERE tenant_id = $1', [tenantId])).toEqual([])
      const verifyCode = '1ABCDEFGHJ'
      const [first, repeated] = await Promise.all([save({ ...job, verifyCode }), save({ ...job, verifyCode: '2ABCDEFGHJ' })])
      expect(first).toMatchObject({ id: ids.documentId, fileId: ids.fileId, sha256, verifyCode: expect.stringMatching(/^[12]ABCDEFGHJ$/u) })
      expect(repeated).toEqual(first)
      expect(await save()).toEqual(first)
      expect(put).toHaveBeenCalledTimes(2)
      expect(new Set(put.mock.calls.map(([key]) => key)).size).toBe(1)
      expect(await pool.query('SELECT signed FROM core.documents WHERE tenant_id = $1 AND id = $2', [tenantId, ids.documentId])).toEqual([{ signed: null }])
      const collision = { ...job, documentId: newId('doc'), fileId: newId('fil'), verifyCode: first.verifyCode }
      await expect(save(collision)).rejects.toMatchObject({ code: 'document.verify_code_collision' })
      expect(put).toHaveBeenCalledTimes(2)
      expect(await pool.query('SELECT id FROM core.files WHERE tenant_id = $1 AND id = $2', [tenantId, collision.fileId])).toEqual([])
      expect(await pool.query(`SELECT sha256, name, owner_id AS "ownerId" FROM core.files WHERE tenant_id = $1 AND id = $2`,
        [tenantId, ids.fileId])).toEqual([{ sha256, name: 'document-publication-1.pdf', ownerId: ids.documentId }])
      expect(await pool.query(`SELECT payload->'data' AS data FROM core.outbox WHERE tenant_id = $1 AND type = 'document.generated'`,
        [tenantId])).toEqual([{ data: { submissionId, templateId, fileId: ids.fileId, sha256 } }])
      await pool.query('UPDATE core.submissions SET anonymized_at = statement_timestamp() WHERE tenant_id = $1 AND id = $2', [tenantId, submissionId])
      await expect(save()).rejects.toMatchObject({ code: 'submissions.not_found' })
    } finally { await rm(directory, { recursive: true, force: true }) }
  })
})
