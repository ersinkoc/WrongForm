import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createWrongformKernel, emptySchema, newId, runCoreMigrations } from '@wrongform/kernel'
import type { DatabasePools } from '@wrongform/kernel'
import { createLocalStorage, createResponseRetentionJob, startResponseRetentionWorker } from '@wrongform/server'
import { expect, test, vi } from 'vitest'
import { identityDatabase } from './identity-test-fixture.js'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { PostgresJobQueue } from './pg-boss.js'
import { withTestDatabase } from './test-database.js'

const signal = new AbortController().signal
const personal = 'Synthetic personal details'
const email = 'respondent@example.test'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('applies the published response retention rule and resumes private file removal', async () => {
  await withTestDatabase(async ({ pool, url }) => {
    await runCoreMigrations(pool)
    const { database, tenantId, formId } = await seedRealtimeForm(pool, Buffer.alloc(32, 127))
    const directory = await mkdtemp(join(tmpdir(), 'wrongform-retention-'))
    const kernel = await createWrongformKernel({ directory, database, plugins: [], hookLogger: { warn() {}, error() {} } })
    const queue = new PostgresJobQueue(url, () => {})
    let stop: (() => Promise<void>) | undefined
    try {
      const base = emptySchema('en')
      type Rule = { readonly action: 'delete' | 'anonymize'; readonly afterDays: number }
      const schema = (retention?: Rule) => retention ? { ...base, settings: { ...base.settings, retention } } : base
      const deletion = { action: 'delete', afterDays: 2 } as const
      const anonymization = { action: 'anonymize', afterDays: 2 } as const
      async function form(organization = tenantId, ruleInDraft?: Rule) {
        const id = newId('frm')
        await pool.query(`
          INSERT INTO core.forms (id,tenant_id,workspace_id,title,slug,status,draft_schema,created_by)
          SELECT $1,w.tenant_id,w.id,'Retention fixture','retention-' || lower(right($1, 26)),'draft',$3,f.created_by
          FROM core.workspaces w CROSS JOIN core.forms f WHERE w.tenant_id = $2 AND f.id = $4
        `, [id, organization, schema(ruleInDraft), formId])
        return id
      }
      async function version(form: string, number: number, rule?: Rule, organization = tenantId) {
        const id = newId('fv')
        await pool.query(`
          INSERT INTO core.form_versions (id,tenant_id,form_id,version,schema,schema_hash,plugin_lock,draft_rev,published_by)
          VALUES ($1,$2,$3,$4,$5,'fixture','{}',0,'fixture')
        `, [id, organization, form, number, schema(rule)])
        return id
      }
      function publish(form: string, publication: string, organization = tenantId) {
        return pool.query("UPDATE core.forms SET current_version_id = $3, status = 'published' WHERE tenant_id = $1 AND id = $2",
          [organization, form, publication])
      }
      async function response(form: string, publication: string, number: number, ageHours: number, organization = tenantId) {
        const id = newId('sub')
        await pool.query(`
          INSERT INTO core.submissions (id,tenant_id,form_id,form_version_id,number,"values",meta,respondent_email,created_at)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,statement_timestamp() - $9::int * interval '1 hour')
        `, [id, organization, form, publication, number, { contact: email, note: personal }, { note: personal }, email, ageHours])
        return id
      }

      const deletePublication = await version(formId, 1, deletion)
      await publish(formId, deletePublication)
      const due = await response(formId, deletePublication, 1, 49)
      const recent = await response(formId, deletePublication, 2, 47)
      const heldForm = await form()
      const heldPublication = await version(heldForm, 1, deletion)
      await publish(heldForm, heldPublication)
      const heldResponse = await response(heldForm, heldPublication, 1, 49)
      const [manager] = await pool.query("SELECT id FROM core.users WHERE email = 'editor@example.test'")
      const holdActor = typeof manager?.id === 'string' ? manager.id : expect.unreachable('Expected a manager')
      const hold = async (type: 'form' | 'submission', subject: string) => {
        const id = newId('lhd')
        await pool.query(`
          INSERT INTO core.legal_holds (id,tenant_id,subject_type,subject_id,created_by,reason)
          VALUES ($1,$2,$3,$4,$5,'Private case review')
        `, [id, tenantId, type, subject, holdActor])
        return id
      }
      await hold('form', heldForm)
      const anonymousForm = await form()
      const anonymousPublication = await version(anonymousForm, 1, anonymization)
      await publish(anonymousForm, anonymousPublication)
      const anonymized = await response(anonymousForm, anonymousPublication, 1, 49)
      const unchanged = await form(tenantId, deletion)
      const older = await version(unchanged, 1, deletion)
      await publish(unchanged, await version(unchanged, 2))
      const noCurrentRule = await response(unchanged, older, 1, 49)
      const changing = await form()
      const changingPublication = await version(changing, 1, deletion)
      const replacement = await version(changing, 2)
      await publish(changing, changingPublication)
      const changedRule = await response(changing, changingPublication, 1, 49)
      const archived = await form()
      const archivedPublication = await version(archived, 1, deletion)
      await publish(archived, archivedPublication)
      const archivedResponse = await response(archived, archivedPublication, 1, 49)
      await pool.query("UPDATE core.forms SET status = 'archived', deleted_at = now() WHERE tenant_id = $1 AND id = $2", [tenantId, archived])
      const suspended = newId('tnt')
      await pool.query("INSERT INTO core.tenants (id,slug,name,status,plan_id) VALUES ($1,'suspended','Suspended','suspended','realtime-test')", [suspended])
      await pool.query("INSERT INTO core.workspaces (id,tenant_id,name) VALUES ($1,$2,'Suspended')", [newId('ws'), suspended])
      const suspendedForm = await form(suspended)
      const suspendedPublication = await version(suspendedForm, 1, deletion, suspended)
      await publish(suspendedForm, suspendedPublication, suspended)
      const suspendedResponse = await response(suspendedForm, suspendedPublication, 1, 49, suspended)
      const softDeleted = await response(formId, deletePublication, 3, 47)
      const addInsight = (organization: string, submissionId: string, kind: string) =>
        database.withTenant(organization, tx => tx.query(`
          INSERT INTO core.submission_insights (id, tenant_id, submission_id, kind, data, model, job_id)
          VALUES ($1,$2,$3,$4,$5,'fixture-model',$6)
        `, [newId('job'), organization, submissionId, kind, { value: personal }, newId('job')]))
      const insights = (organization: string) => database.withTenant(organization, tx => tx.query(
        'SELECT submission_id FROM core.submission_insights ORDER BY submission_id',
      ))
      for (const id of [due, anonymized, recent, archivedResponse, softDeleted]) await addInsight(tenantId, id, 'summary')
      await addInsight(tenantId, anonymized, 'extract')
      await addInsight(tenantId, due, 'classification')
      await addInsight(suspended, suspendedResponse, 'summary')
      await expect(addInsight(suspended, anonymized, 'summary')).rejects.toMatchObject({ code: '23503' })
      await database.withTenant(tenantId, tx => tx.query(
        'UPDATE core.submissions SET deleted_at = now() WHERE tenant_id = $1 AND id = $2', [tenantId, softDeleted],
      ))
      expect(await insights(tenantId)).toEqual([due, due, anonymized, anonymized, recent, archivedResponse, softDeleted]
        .sort().map(submission_id => ({ submission_id })))
      await expect(database.withPlatform('jobs', async tx => {
        await tx.query('UPDATE core.submissions SET anonymized_at = now() WHERE tenant_id = $1 AND id = $2', [tenantId, anonymized])
        expect(await tx.query('SELECT id FROM core.submission_insights WHERE tenant_id = $1 AND submission_id = $2', [tenantId, anonymized])).toEqual([])
        await tx.query('DELETE FROM core.submissions WHERE tenant_id = $1 AND id = $2', [tenantId, recent])
        expect(await tx.query('SELECT id FROM core.submission_insights WHERE tenant_id = $1 AND submission_id = $2', [tenantId, recent])).toEqual([])
        throw new Error('Test rollback')
      })).rejects.toThrow('Test rollback')
      expect(await pool.query('SELECT anonymized_at FROM core.submissions WHERE tenant_id = $1 AND id = $2', [tenantId, anonymized]))
        .toEqual([{ anonymized_at: null }])
      expect(await pool.query('SELECT kind FROM core.submission_insights WHERE tenant_id = $1 AND submission_id = $2 ORDER BY kind', [tenantId, anonymized]))
        .toEqual([{ kind: 'extract' }, { kind: 'summary' }])

      const templateId = newId('dt')
      await database.withTenant(tenantId, async tx => {
        await tx.query(`
          INSERT INTO core.document_templates (id, tenant_id, form_id, name, kind, current_version)
          VALUES ($1,$2,$3,'Retention template','auto',1)
        `, [templateId, tenantId, formId])
        await tx.query(`
          INSERT INTO core.document_template_versions (tenant_id, template_id, version, definition) VALUES ($1,$2,1,'{}')
        `, [tenantId, templateId])
      })
      const local = createLocalStorage(directory)
      const documentId = newId('doc')
      async function attachment(owner: string, type: 'document' | 'submission') {
        const id = newId('fil')
        const storageKey = `t/${tenantId}/2026/12/${id}`
        const bytes = new TextEncoder().encode(personal)
        const mime = type === 'document' ? 'application/pdf' : 'text/plain'
        const hash = Buffer.from(await crypto.subtle.digest('SHA-256', bytes)).toString('hex')
        await local.put(storageKey, new Response(bytes).body ?? expect.unreachable('Expected fixture bytes'), { size: bytes.length, mime })
        await pool.query(`
          INSERT INTO core.files (id,tenant_id,adapter,storage_key,name,mime,size,status,owner_type,owner_id,sha256)
          VALUES ($1,$2,'local',$3,$4,$5,$6,'clean',$7,$8,$9)
        `, [id, tenantId, storageKey, personal, mime, bytes.length, type, owner, hash])
        return { id, storageKey, hash }
      }
      const attachmentToDelete = await attachment(due, 'submission')
      const pdf = await attachment(documentId, 'document')
      await database.withTenant(tenantId, tx => tx.query(`
        INSERT INTO core.documents (id, tenant_id, submission_id, template_id, template_version, file_id, sha256, verify_code)
        VALUES ($1,$2,$3,$4,1,$5,$6,'RETENT10N1')
      `, [documentId, tenantId, due, templateId, pdf.id, pdf.hash]))
      const attachmentToKeep = await attachment(recent, 'submission')
      const anonymousFile = await attachment(anonymized, 'submission')

      await queue.start()
      await pool.query('GRANT SELECT, UPDATE ON ALL TABLES IN SCHEMA pgboss TO wrongform_platform')
      const report = vi.fn()
      const removed: string[] = []
      let storageAvailable = false
      const storage = { name: 'local', driver: { ...local, async delete(object: string) {
        if (!storageAvailable && object === pdf.storageKey) throw new Error('Temporary object store failure')
        removed.push(object)
        await local.delete(object)
      } } }

      // Another connection must wait for the removal decision before it can record a hold.
      const expectHoldToWait = async (form: string, response: string) => {
        for (const [type, subject] of [['form', form], ['submission', response]] as const) {
          await expect(pool.transaction(async tx => {
            await tx.query("SET LOCAL lock_timeout = '250ms'")
            await tx.query(`INSERT INTO core.legal_holds (id,tenant_id,subject_type,subject_id,created_by,reason)
              VALUES ($1,$2,$3,$4,$5,'Late case review')`, [newId('lhd'), tenantId, type, subject, holdActor])
          })).rejects.toMatchObject({ code: '55P03' })
        }
        lateHolds += 1
      }
      let lateHolds = 0

      // Publish a replacement after discovery and before the worker can acquire its write locks.
      let replaced = false
      const racingDatabase: Pick<DatabasePools, 'withPlatform'> = {
        withPlatform: (operation, run) => database.withPlatform(operation, tx => run({
          async query(statement, parameters) {
            if (!lateHolds && statement.includes('FROM core.legal_holds') && parameters?.includes(due)) await expectHoldToWait(formId, due)
            const result = await tx.query(statement, parameters)
            if (!replaced && statement.includes('SELECT candidate.id')) {
              await publish(changing, replacement)
              replaced = true
            }
            return result
          },
        })),
      }
      const run = createResponseRetentionJob({ database: racingDatabase, kernel, storage, report })
      const audit = () => pool.query(`
        SELECT subject_id, actor, data FROM core.audit_log
        WHERE tenant_id = $1 AND action = 'submission.retention_completed' ORDER BY subject_id
      `, [tenantId])
      const name = 'core.retention.responses'
      stop = await startResponseRetentionWorker(queue, run)
      expect(await pool.query('SELECT cron, timezone FROM pgboss.schedule WHERE name = $1', [name]))
        .toEqual([{ cron: '0 6 * * *', timezone: 'UTC' }])
      await queue.send(name, { kind: 'cron' }, { singletonKey: 'response-retention-fixture' })
      await expect.poll(audit, { timeout: 8_000 }).toEqual([{
        subject_id: anonymized, actor: { type: 'system', id: null },
        data: { action: 'anonymize', afterDays: 2, formId: anonymousForm, publicationId: anonymousPublication },
      }])
      if (stop) await stop()
      stop = undefined

      expect(replaced).toBe(true)
      expect(lateHolds).toBe(1)
      expect(report).toHaveBeenCalledTimes(1)
      expect(await pool.query("SELECT action, completed_at FROM core.submission_retention_runs WHERE tenant_id = $1 AND submission_id = $2",
        [tenantId, due])).toEqual([{ action: 'delete', completed_at: null }])
      expect(await pool.query(`SELECT "values", meta, respondent_email, deleted_at IS NOT NULL AS hidden
        FROM core.submissions WHERE tenant_id = $1 AND id = ANY($2::text[]) ORDER BY id`, [tenantId, [due, anonymized]]))
        .toEqual([due, anonymized].sort().map(id => ({
          values: { contact: null, note: null }, meta: {}, respondent_email: null, hidden: id === due,
        })))
      expect(await pool.query('SELECT revoked_at IS NOT NULL AS revoked FROM core.documents WHERE tenant_id = $1 AND id = $2',
        [tenantId, documentId])).toEqual([{ revoked: true }])
      expect(await local.head(pdf.storageKey)).not.toBeNull()
      expect(await local.head(anonymousFile.storageKey)).toBeNull()
      await expect(addInsight(tenantId, anonymized, 'summary')).rejects.toMatchObject({ code: '23503' })

      expect(await pool.query('SELECT anonymized_at, deleted_at FROM core.submissions WHERE tenant_id = $1 AND id = $2',
        [tenantId, heldResponse])).toEqual([{ anonymized_at: null, deleted_at: null }])
      expect(await pool.query('SELECT submission_id FROM core.submission_retention_runs WHERE tenant_id = $1 AND submission_id = $2',
        [tenantId, heldResponse])).toEqual([])

      await publish(formId, await version(formId, 2))
      const paused = await hold('submission', due)
      storageAvailable = true
      await run(signal)
      expect(await local.head(pdf.storageKey)).not.toBeNull()
      expect(await pool.query('SELECT completed_at FROM core.submission_retention_runs WHERE tenant_id = $1 AND submission_id = $2',
        [tenantId, due])).toEqual([{ completed_at: null }])
      expect(await pool.query(`
        SELECT DISTINCT subject_id, data FROM core.audit_log WHERE tenant_id = $1 AND action = 'legal_hold.removal_blocked' ORDER BY subject_id
      `, [tenantId])).toEqual([heldResponse, due].sort().map(subject_id => ({
        subject_id, data: { operation: 'response_retention' },
      })))
      await pool.query(`
        UPDATE core.legal_holds SET released_at = clock_timestamp(), released_by = $3 WHERE tenant_id = $1 AND id = $2
      `, [tenantId, paused, holdActor])
      await pool.query("UPDATE core.tenants SET db_target = 'dedicated:fixture' WHERE id = $1", [tenantId])
      await run(signal)
      expect(await local.head(pdf.storageKey)).not.toBeNull()
      expect(await pool.query('SELECT completed_at FROM core.submission_retention_runs WHERE tenant_id = $1 AND submission_id = $2',
        [tenantId, due])).toEqual([{ completed_at: null }])
      await pool.query("UPDATE core.tenants SET db_target = 'shared' WHERE id = $1", [tenantId])
      await pool.query('UPDATE core.tenants SET response_retention_min_days = 60 WHERE id = $1', [tenantId])
      await run(signal)
      await run(signal)
      await pool.query('UPDATE core.tenants SET response_retention_min_days = NULL WHERE id = $1', [tenantId])
      expect(report).toHaveBeenCalledTimes(1)
      expect(removed.filter(object => object === attachmentToDelete.storageKey)).toEqual([attachmentToDelete.storageKey])
      expect(await local.head(attachmentToDelete.storageKey)).toBeNull()
      expect(await local.head(pdf.storageKey)).toBeNull()
      expect(await local.head(attachmentToKeep.storageKey)).not.toBeNull()
      expect(await pool.query('SELECT id FROM core.documents')).toEqual([])
      expect(await pool.query('SELECT id FROM core.files WHERE id = ANY($1::text[])', [[pdf.id, attachmentToDelete.id]])).toEqual([])
      expect(await pool.query('SELECT id FROM core.submissions WHERE id = $1', [due])).toEqual([])
      expect(await insights(tenantId)).toEqual([recent, archivedResponse, softDeleted].sort().map(submission_id => ({ submission_id })))
      expect(await insights(suspended)).toEqual([{ submission_id: suspendedResponse }])
      const keep = [recent, noCurrentRule, changedRule, archivedResponse, suspendedResponse, heldResponse].sort()
      expect(await pool.query(`SELECT id, "values", anonymized_at FROM core.submissions
        WHERE id = ANY($1::text[]) ORDER BY id`, [keep])).toEqual(keep.map(id => ({
        id, values: { contact: email, note: personal }, anonymized_at: null,
      })))
      expect(await audit()).toEqual([
        { subject_id: due, actor: { type: 'system', id: null },
          data: { action: 'delete', afterDays: 2, formId, publicationId: deletePublication } },
        { subject_id: anonymized, actor: { type: 'system', id: null },
          data: { action: 'anonymize', afterDays: 2, formId: anonymousForm, publicationId: anonymousPublication } },
      ].sort((a, b) => a.subject_id.localeCompare(b.subject_id)))
      expect(await database.withTenant(suspended, tx => tx.query('SELECT tenant_id FROM core.submission_retention_runs'))).toEqual([])

      const deleteAnonymized = await version(anonymousForm, 2, deletion)
      await publish(anonymousForm, deleteAnonymized)
      await run(signal)
      expect(await pool.query('SELECT id FROM core.submissions WHERE id = $1', [anonymized])).toEqual([])
      expect(await pool.query(`
        SELECT action FROM core.submission_retention_runs
        WHERE tenant_id = $1 AND submission_id = $2 AND completed_at IS NOT NULL ORDER BY action
      `, [tenantId, anonymized])).toEqual([{ action: 'anonymize' }, { action: 'delete' }])
      expect(report).toHaveBeenCalledTimes(1)

      const control = newId('tnt')
      await pool.query("INSERT INTO core.tenants (id,slug,name,status,plan_id) VALUES ($1,'retention-control','Control','active','realtime-test')", [control])
      await pool.query("INSERT INTO core.workspaces (id,tenant_id,name) VALUES ($1,$2,'Control')", [newId('ws'), control])
      const floorForm = await form()
      const floorPublication = await version(floorForm, 1, anonymization)
      await publish(floorForm, floorPublication)
      const protectedByFloor = await response(floorForm, floorPublication, 1, 49)
      const elapsedFloor = await response(floorForm, floorPublication, 2, 97)
      const youngerThanForm = await response(floorForm, floorPublication, 3, 47)
      const controlForm = await form(control)
      const controlPublication = await version(controlForm, 1, anonymization, control)
      await publish(controlForm, controlPublication, control)
      const otherResponse = await response(controlForm, controlPublication, 1, 49, control)
      await pool.query('UPDATE core.tenants SET response_retention_min_days = 4 WHERE id = $1', [tenantId])
      const recordedDays = (organization: string, id: string) => pool.query(`
        SELECT after_days::int AS days FROM core.submission_retention_runs
        WHERE tenant_id = $1 AND submission_id = $2 AND completed_at IS NOT NULL
      `, [organization, id])
      await run(signal)
      expect(await recordedDays(tenantId, protectedByFloor)).toEqual([])
      expect(await recordedDays(tenantId, elapsedFloor)).toEqual([{ days: 4 }])
      expect(await recordedDays(control, otherResponse)).toEqual([{ days: 2 }])
      await pool.query('UPDATE core.tenants SET response_retention_min_days = 1 WHERE id = $1', [tenantId])
      await run(signal)
      expect(await recordedDays(tenantId, protectedByFloor)).toEqual([{ days: 2 }])
      expect(await recordedDays(tenantId, youngerThanForm)).toEqual([])
    } finally {
      if (stop) await stop()
      await queue.close()
      await kernel.stop()
      await rm(directory, { recursive: true, force: true })
    }
  })
}, 30_000)

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('uses the primary minimum while applying retention only on the assigned target',
  { timeout: 35_000 }, async () => {
    await withTestDatabase(async ({ pool: source }) => withTestDatabase(async ({ pool: target, url }) => {
      await Promise.all([runCoreMigrations(source), runCoreMigrations(target)])
      const { database: primary, tenantId, formId } = await seedRealtimeForm(source, Buffer.alloc(32, 135))
      const [form] = await source.query('SELECT workspace_id, created_by FROM core.forms WHERE tenant_id = $1 AND id = $2', [tenantId, formId])
      const workspace = typeof form?.workspace_id === 'string' ? form.workspace_id : expect.unreachable('Expected fixture workspace')
      const user = typeof form?.created_by === 'string' ? form.created_by : expect.unreachable('Expected fixture owner')
      const reference = 'response-retention'
      const assign = (next: string) => source.query('UPDATE core.tenants SET db_target = $2 WHERE id = $1', [tenantId, next])
      await assign('dedicated:' + reference)
      await source.query('UPDATE core.tenants SET response_retention_min_days = 3 WHERE id = $1', [tenantId])
      await target.query("INSERT INTO core.plans (id,name,limits) VALUES ('realtime-test','Assigned','{}')")
      await target.query(`INSERT INTO core.tenants (id,slug,name,plan_id,status,response_retention_min_days)
        VALUES ($1,'assigned','Assigned','realtime-test','active',1)`, [tenantId])
      await target.query('INSERT INTO core.dedicated_database_owner (tenant_id, target_ref) VALUES ($1,$2)', [tenantId, reference])
      await target.query("INSERT INTO core.workspaces (id,tenant_id,name) VALUES ($1,$2,'Assigned')", [workspace, tenantId])
      const base = emptySchema('en')
      const schema = { ...base, settings: { ...base.settings, retention: { action: 'delete', afterDays: 2 } } }
      await target.query(`INSERT INTO core.forms (id,tenant_id,workspace_id,slug,title,status,draft_schema,created_by)
        VALUES ($1,$2,$3,'assigned-form','Assigned form','published',$4,$5)`, [formId, tenantId, workspace, schema, user])
      const [versionId, due, held, recent] = [newId('fv'), newId('sub'), newId('sub'), newId('sub')]
      for (const pool of [source, target]) {
        await pool.query(`INSERT INTO core.form_versions (id,tenant_id,form_id,version,schema,schema_hash,plugin_lock,draft_rev,published_by)
          VALUES ($1,$2,$3,1,$4,'fixture','{}',0,$5)`, [versionId, tenantId, formId, schema, user])
        await pool.query("UPDATE core.forms SET current_version_id = $3, status = 'published' WHERE tenant_id = $1 AND id = $2",
          [tenantId, formId, versionId])
        await pool.query(`INSERT INTO core.submissions (id,tenant_id,form_id,form_version_id,number,values,meta,created_at)
          VALUES ($5,$1,$2,$3,1,$4,'{}',now() - interval '100 hours'),
            ($6,$1,$2,$3,2,$4,'{}',now() - interval '100 hours'), ($7,$1,$2,$3,3,$4,'{}',now() - interval '60 hours')`,
        [tenantId, formId, versionId, { contact: email }, due, held, recent])
      }
      await target.query(`INSERT INTO core.legal_holds (id,tenant_id,subject_type,subject_id,created_by,reason)
        VALUES ($1,$2,'submission',$3,$4,'Synthetic legal hold')`, [newId('lhd'), tenantId, held, user])
      const directory = await mkdtemp(join(tmpdir(), 'wrongform-assigned-retention-'))
      const kernel = await createWrongformKernel({ directory, database: primary, plugins: [], hookLogger: { warn() {}, error() {} } })
      const queue = new PostgresJobQueue(url, () => expect.unreachable('Assigned retention queue failed'))
      let stop: (() => Promise<void>) | undefined
      try {
        const driver = createLocalStorage(directory)
        const fileId = newId('fil')
        const storageKey = `t/${tenantId}/2026/12/${fileId}`
        const bytes = new TextEncoder().encode(personal)
        const hash = Buffer.from(await crypto.subtle.digest('SHA-256', bytes)).toString('hex')
        await driver.put(storageKey, new Response(bytes).body ?? expect.unreachable('Expected fixture bytes'), { size: bytes.length, mime: 'text/plain' })
        await target.query(`INSERT INTO core.files (id,tenant_id,adapter,storage_key,name,mime,size,status,owner_type,owner_id,sha256)
          VALUES ($1,$2,'local',$3,'details.txt','text/plain',$4,'clean','submission',$5,$6)`, [fileId, tenantId, storageKey, bytes.length, due, hash])
        const report = vi.fn()
        const database = identityDatabase(target, ['jobs'])
        let available = false
        const remove = vi.fn(async (key: string) => {
          if (!available) throw new Error('Temporary object store failure')
          await driver.delete(key)
        })
        const run = createResponseRetentionJob({ database, kernel, report, storage: { name: 'local', driver: { ...driver, delete: remove } },
          assignment: { primary, tenantId, reference } })
        const rows = () => target.query('SELECT id FROM core.submissions WHERE tenant_id = $1 ORDER BY id', [tenantId])
        const record = () => target.query(`SELECT after_days::float8 AS days, completed_at FROM core.submission_retention_runs
          WHERE tenant_id = $1 AND submission_id = $2`, [tenantId, due])
        await queue.start()
        await target.query('GRANT SELECT, UPDATE ON ALL TABLES IN SCHEMA pgboss TO wrongform_platform')
        stop = await startResponseRetentionWorker(queue, run)
        const name = 'core.retention.responses'
        expect(await target.query('SELECT cron, timezone FROM pgboss.schedule WHERE name = $1', [name]))
          .toEqual([{ cron: '0 6 * * *', timezone: 'UTC' }])
        await queue.send(name, { kind: 'cron' }, { singletonKey: 'assigned-response-retention' })
        await expect.poll(() => report.mock.calls.length, { timeout: 10_000 }).toBe(1)
        expect(await record()).toEqual([{ days: 3, completed_at: null }])
        expect(await rows()).toEqual([due, held, recent].sort().map(id => ({ id })))
        await assign('shared')
        available = true
        await run(signal)
        expect(remove).toHaveBeenCalledTimes(1)
        expect(await driver.head(storageKey)).not.toBeNull()
        await assign('dedicated:' + reference)
        await run(signal)
        await run(signal)
        expect(remove).toHaveBeenCalledTimes(2)
        expect(await driver.head(storageKey)).toBeNull()
        expect(await rows()).toEqual([held, recent].sort().map(id => ({ id })))
        expect(await record()).toEqual([{ days: 3, completed_at: expect.any(Date) }])
        expect(await target.query("SELECT id FROM core.outbox WHERE tenant_id = $1 AND type = 'submission.retention_completed'", [tenantId])).toHaveLength(1)
        expect(await source.query('SELECT id FROM core.submissions WHERE tenant_id = $1 ORDER BY id', [tenantId]))
          .toEqual([due, held, recent].sort().map(id => ({ id })))
        expect(await source.query("SELECT id FROM core.audit_log WHERE tenant_id = $1 AND action = 'legal_hold.removal_blocked'", [tenantId]))
          .not.toEqual([])
      } finally {
        try { await stop?.() } finally {
          try { await queue.close() } finally {
            try { await kernel.stop() } finally { await rm(directory, { force: true, recursive: true }) }
          }
        }
      }
    }))
  })
