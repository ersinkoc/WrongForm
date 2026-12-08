import { createWrongformKernel, emptySchema, HookPipeline, newId, runCoreMigrations } from '@wrongform/kernel'
import { createSubmissionWriter, identifyAccessLink, startRespondentSession } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const runInPostgres = test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')
const masterKey = Buffer.alloc(32, 63)
const now = new Date('2026-07-26T14:00:10Z')

runInPostgres('commits only one response per verified address and binds the accepted file to its exact field', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const { database, tenantId, formId } = await seedRealtimeForm(pool, masterKey)
    const base = emptySchema('en')
    const field = newId('nd')
    const category = newId('nd')
    const versionId = newId('fv')
    const schema = {
      ...base,
      settings: { ...base.settings, limits: { onePer: 'verifiedEmail', maxSubmissions: 4 } },
      pages: base.pages.map(page => ({ ...page, children: [field, category] })),
      nodes: {
        [field]: { id: field, kind: 'field', type: 'core-fields/file', key: 'attachment', props: { maxSizeMb: 1, maxFiles: 1, accept: ['.txt'] },
          typeVersion: 1, layout: { span: 12 }, sensitive: true },
        [category]: { id: category, kind: 'field', type: 'core-fields/text', key: 'category', props: {}, typeVersion: 1, layout: { span: 12 } },
      },
    }
    await pool.query(`
      INSERT INTO core.form_versions (id, tenant_id, form_id, version, schema, schema_hash, plugin_lock, draft_rev, published_by)
      VALUES ($1,$2,$3,1,$4::jsonb,'fixture','{}',0,'fixture')
    `, [versionId, tenantId, formId, schema])
    await pool.query("UPDATE core.forms SET current_version_id = $3, status = 'published' WHERE tenant_id = $1 AND id = $2", [tenantId, formId, versionId])
    const location = await identifyAccessLink(database, { tenantSlug: 'realtime-test', slug: 'realtime-form' })
      ?? expect.unreachable('Expected the fixture link')
    async function open(email: string) {
      const session = await startRespondentSession({ database, location, expectedVersionId: versionId, now, requestedLocale: null, acceptLanguage: null })
      if (session.kind !== 'started') return expect.unreachable('Expected a started session')
      const verified = { email }
      await pool.query('UPDATE core.respondent_sessions SET verified = $3::jsonb WHERE tenant_id = $1 AND id = $2', [tenantId, session.session.id, verified])
      return { ...session, verified }
    }
    const first = await open('applicant@example.test')
    const second = await open('APPLICANT@example.test')
    const third = await open('other@example.test')
    async function addFile(sessionId: string, fieldPath = ['attachment']) {
      const fileId = newId('fil')
      const file = { fileId, name: 'request.txt', mime: 'text/plain', size: 12 }
      await pool.query(`
        INSERT INTO core.files (id,tenant_id,adapter,storage_key,name,mime,size,sha256,status,owner_type,owner_id,respondent_session_id,expires_at)
        VALUES ($1,$2,'local',$3,$4,$5,$6,$7,'quarantined','respondent_session',$8,$8,$9)
      `, [fileId, tenantId, 't/' + tenantId + '/2026/07/' + fileId, file.name, file.mime, file.size, 'a'.repeat(64), sessionId, first.session.expiresAt])
      await pool.query(`
        INSERT INTO core.uploads (id,tenant_id,file_id,length,offset_bytes,owner_session_id,metadata,expires_at)
        VALUES ($1,$2,$3,$4,$4,$5,$6::jsonb,$7)
      `, [newId('upl'), tenantId, fileId, file.size, sessionId, { path: fieldPath }, first.session.expiresAt])
      return file
    }
    const attachment = await addFile(first.session.id)
    const wrongPath = await addFile(third.session.id, ['different_field'])
    const validThird = await addFile(third.session.id)
    await pool.query(`
      INSERT INTO core.respondent_drafts (session_id,tenant_id,values,expires_at) VALUES ($1,$2,'{"answer":"old"}',$3)
    `, [third.session.id, tenantId, third.session.expiresAt])
    const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} } })
    try {
      const hooks = new HookPipeline(() => new Set(['fixture-policy']), { warn() {}, error() {} })
      hooks.on({ id: 'fixture-policy', trust: 'core' }, 'submission.beforeSave', ({ submission }) => {
        const values = JSON.stringify(submission.values)
        expect(values).not.toContain(validThird.fileId)
        expect(values).not.toContain(attachment.fileId)
        if (values.includes('category')) expect(submission.values).toEqual({ attachment: '[encrypted]', category: 'Ordinary label' })
        return { submission: { ...submission, tags: ['review'], meta: { source: 'web', locale: 'en', durationMs: 2000, extra: { received: true } } } }
      })
      const write = createSubmissionWriter({ ...kernel, hooks }, masterKey)
      const save = (respondent: typeof first, values: Readonly<Record<string, unknown>>, rollback = false) => kernel.requests.run({
        requestId: 'req_fixture', actor: { kind: 'respondent', id: respondent.session.id }, tenantId, locale: 'en', now,
        permissions: { tenant: new Set(), workspaces: new Map() },
      }, () => database.withTenant(tenantId, async tx => {
        const saved = await write(tx, respondent, { values, elapsedMs: 2000, now })
        if (rollback) throw new Error('Abort the completed transaction')
        return saved
      }))
      await expect(save(third, { attachment: [attachment] })).rejects.toMatchObject({ code: 'validation.submission_file' })
      await expect(save(third, { attachment: [wrongPath] })).rejects.toMatchObject({ code: 'validation.submission_file' })
      await expect(save(first, { attachment: [{ ...attachment, size: 13 }] })).rejects.toMatchObject({ code: 'validation.submission_file' })
      await expect(save(third, { attachment: [validThird] }, true)).rejects.toThrow('Abort the completed transaction')
      expect(await pool.query('SELECT id FROM core.submissions WHERE tenant_id = $1', [tenantId])).toEqual([])
      expect(await pool.query('SELECT last_number FROM core.form_submission_counters WHERE tenant_id = $1', [tenantId])).toEqual([])
      expect(await pool.query('SELECT used_count FROM core.access_links WHERE id = $1', [location.linkId])).toEqual([{ used_count: 0 }])
      expect(await pool.query('SELECT owner_type, owner_id FROM core.files WHERE id = $1', [validThird.fileId]))
        .toEqual([{ owner_type: 'respondent_session', owner_id: third.session.id }])
      expect(await pool.query("SELECT id FROM core.outbox WHERE type = 'submission.created'")).toEqual([])
      expect(await pool.query('SELECT id FROM core.submission_events')).toEqual([])
      expect(await pool.query('SELECT values FROM core.respondent_drafts WHERE tenant_id = $1 AND session_id = $2', [tenantId, third.session.id]))
        .toEqual([{ values: { answer: 'old' } }])

      const successes = await Promise.allSettled([save(first, { attachment: [attachment] }), save(second, {})])
      expect(successes.filter(result => result.status === 'fulfilled')).toHaveLength(1)
      expect(successes.find(result => result.status === 'rejected')).toMatchObject({ reason: { code: 'conflict.submission_identity' } })
      const accepted = await pool.query('SELECT id, number::int, session_id FROM core.submissions WHERE tenant_id = $1', [tenantId])
      const [row] = accepted
      expect(accepted).toHaveLength(1)
      expect(row?.number).toBe(1)
      const file = await pool.query('SELECT owner_type, owner_id, respondent_session_id, expires_at FROM core.files WHERE id = $1', [attachment.fileId])
      if (row?.session_id === first.session.id) {
        expect(file).toEqual([{ owner_type: 'submission', owner_id: row.id, respondent_session_id: first.session.id, expires_at: null }])
      } else {
        expect(file[0]).toMatchObject({ owner_type: 'respondent_session', owner_id: first.session.id })
      }
      expect(await pool.query('SELECT used_count FROM core.access_links WHERE id = $1', [location.linkId])).toEqual([{ used_count: 1 }])
      expect(await pool.query('SELECT submission_id, type FROM core.submission_events')).toEqual([{ submission_id: row?.id, type: 'created' }])
      expect(await pool.query("SELECT payload->'subject'->>'id' AS id FROM core.outbox WHERE type = 'submission.created'")).toEqual([{ id: row?.id }])
      const thirdSaved = await save(third, { attachment: [validThird], category: 'Ordinary label' })
      expect(thirdSaved.number).toBe(2)
      await expect(pool.query(`SELECT payload #> '{data,values}' AS values FROM core.outbox
        WHERE tenant_id = $1 AND type = 'submission.created' AND payload #>> '{subject,id}' = $2`, [tenantId, thirdSaved.id]))
        .resolves.toEqual([{ values: { attachment: '[encrypted]', category: 'Ordinary label' } }])
      expect(await pool.query('SELECT session_id FROM core.respondent_drafts WHERE tenant_id = $1 AND session_id = $2', [tenantId, third.session.id]))
        .toEqual([])
      expect(await pool.query('SELECT owner_type, owner_id, expires_at FROM core.files WHERE id = $1', [validThird.fileId]))
        .toEqual([{ owner_type: 'submission', owner_id: thirdSaved.id, expires_at: null }])
      expect(await pool.query("SELECT tags, meta->'extra' AS extra FROM core.submissions WHERE id = $1", [thirdSaved.id]))
        .toEqual([{ tags: ['review'], extra: { received: true } }])
      expect(await database.withTenant(tenantId, tx => tx.query('SELECT file_id FROM core.attach_submitted_files($1,$2,$3,$4::text[])',
        [tenantId, thirdSaved.id, third.session.id, [wrongPath.fileId]]))).toEqual([])
      await expect(database.withTenant(tenantId, tx => tx.query("UPDATE core.files SET owner_type = 'submission' WHERE id = $1", [wrongPath.fileId])))
        .rejects.toMatchObject({ code: '42501' })
    } finally { await kernel.stop() }
  })
})
