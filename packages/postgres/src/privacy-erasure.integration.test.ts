import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { DatabasePools, TenantContentRouter } from '@wrongform/kernel'
import { createIdentitySessions, createWrongformKernel, emptySchema, EventDeliveries, EventProcessor, newId, runCoreMigrations, SecretKeyRing } from '@wrongform/kernel'
import { createFileAccessRoutes, createHttpApp, createLocalStorage, createPrivacyErasureJob, createPrivacyErasureRoutes,
  createPrivacyRequestRoutes, createSessionAuthenticator } from '@wrongform/server'
import { privacyErasureScopeSchema, privacyRequestSchema } from '@wrongform/builder-core'
import { expect, test, vi } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { identityDatabase } from './identity-test-fixture.js'
import { PostgresJobQueue } from './pg-boss.js'
import { withTestDatabase } from './test-database.js'

const origin = 'https://forms.example.test'
const path = '/api/v1/gdpr-requests'
const email = 'subject@example.test'
const answer = 'Synthetic personal details'
const signal = new AbortController().signal

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('confirms, anonymizes, and resumes only the approved erasure scope', async () => {
  await withTestDatabase(async ({ pool, url }) => {
    await runCoreMigrations(pool)
    const key = Buffer.alloc(32, 132)
    const { database, tenantId, formId, roleId, cookie, csrfToken } = await seedRealtimeForm(pool, key)
    const directory = await mkdtemp(join(tmpdir(), 'wrongform-erasure-'))
    const kernel = await createWrongformKernel({ directory, database, plugins: [], secretKeys: new SecretKeyRing(1, [{ version: 1, key }]),
      hookLogger: { warn() {}, error() {} } })
    const queue = new PostgresJobQueue(url, () => {})
    try {
      await queue.start()
      const secrets = kernel.secrets ?? expect.unreachable('Expected a secret store')
      const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Expected authorization')
      const sessions = createIdentitySessions(database, { masterKey: key })
      const versionId = newId('fv')
      const nodeId = newId('nd')
      const base = emptySchema('en')
      const schema = { ...base, pages: base.pages.map(page => ({ ...page, children: [nodeId] })),
        nodes: { [nodeId]: { id: nodeId, kind: 'field', type: 'core-fields/email', key: 'contact', typeVersion: 1, props: {}, layout: { span: 12 } } } }
      await pool.query(`
        INSERT INTO core.form_versions (id,tenant_id,form_id,version,schema,schema_hash,plugin_lock,draft_rev,published_by)
        VALUES ($1,$2,$3,1,$4,'fixture','{}',0,'fixture')
      `, [versionId, tenantId, formId, schema])
      const [link] = await pool.query('SELECT id FROM core.access_links WHERE tenant_id = $1 AND form_id = $2', [tenantId, formId])
      const linkId = typeof link?.id === 'string' ? link.id : expect.unreachable('Expected a form link')
      async function respondent(digit: string) {
        const sessionId = newId('rs')
        await pool.query(`
          INSERT INTO core.respondent_sessions
            (id, tenant_id, form_id, form_version_id, link_id, token_hash, now_anchor, initial_values, verified, locale, expires_at)
          VALUES ($1,$2,$3,$4,$5,$6,now(),$7,$7,'en',now() + interval '1 day')
        `, [sessionId, tenantId, formId, versionId, linkId, digit.repeat(64), { email }])
        await pool.query(`
          INSERT INTO core.respondent_drafts (tenant_id,session_id,values,expires_at) VALUES ($1,$2,$3,now() + interval '1 day')
        `, [tenantId, sessionId, { contact: email }])
        await pool.query(`
          INSERT INTO core.respondent_verifications
            (tenant_id,session_id,channel,nonce,code_hash,recipient_ciphertext,key_version,issued_at,expires_at)
          VALUES ($1,$2,'email',$3,$4,$5,1,now(),now() + interval '5 minutes')
        `, [tenantId, sessionId, 'a'.repeat(43), digit.repeat(64), Buffer.alloc(32, 3)])
        return sessionId
      }
      const exclusive = await respondent('a')
      const shared = await respondent('b')
      async function submit(number: number, contact: string, sessionId: string, address: string | null = null) {
        const id = newId('sub')
        await pool.query(`
          INSERT INTO core.submissions (id,tenant_id,form_id,form_version_id,number,session_id,link_id,"values",meta,respondent_email)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
        `, [id, tenantId, formId, versionId, number, sessionId, linkId, { contact, private: answer }, { source: 'web', detail: answer }, address])
        return id
      }
      const selected = await submit(1, email, exclusive, email)
      const second = await submit(2, email, shared)
      const retained = await submit(3, 'other@example.test', shared)
      for (const submissionId of [selected, second, retained]) {
        await database.withTenant(tenantId, tx => tx.query(`
          INSERT INTO core.submission_insights (id,tenant_id,submission_id,kind,data,model,job_id)
          VALUES ($1,$2,$3,'summary',$4,'fixture-model',$5)
        `, [newId('job'), tenantId, submissionId, { summary: answer }, newId('job')]))
      }
      await pool.query(`
        INSERT INTO core.submission_events (id,tenant_id,submission_id,type,actor,data)
        VALUES ($1,$2,$3,'note','{"type":"user","id":"fixture"}',$4)
      `, [newId('evt'), tenantId, selected, { text: answer }])
      await pool.query(`
        INSERT INTO core.submission_correction_requests (id,tenant_id,submission_id,note,token_digest,created_at,expires_at)
        VALUES ($1,$2,$3,$4,$5,now(),now() + interval '1 day')
      `, [newId('cor'), tenantId, selected, answer, 'c'.repeat(64)])

      const outbox = kernel.events.outbox ?? expect.unreachable('Expected a transactional outbox')
      const submissionEvent = await outbox.transaction({ tenantId, requestId: 'fixture', actor: { kind: 'respondent', id: exclusive }, now: new Date() },
        tx => tx.emit('submission.created', { formId, versionId, number: 1, values: { contact: email, private: answer }, meta: { detail: answer } },
          { subject: { type: 'submission', id: selected } }))
      await pool.query('GRANT SELECT, UPDATE ON ALL TABLES IN SCHEMA pgboss TO wrongform_platform')
      await queue.ensureQueue('evt.fixture')
      await queue.send('evt.fixture', { event: submissionEvent }, { singletonKey: submissionEvent.id })
      await pool.query(`
        INSERT INTO core.event_deliveries (id,tenant_id,consumer,event_id,generation,attempt,status,event)
        VALUES ($1,$2,'fixture',$3,0,1,'queued',$4)
      `, [newId('job'), tenantId, submissionEvent.id, { ...submissionEvent }])

      const local = createLocalStorage(directory)
      const bytes = new TextEncoder().encode(answer)
      async function attachment(owner: string, session: string, staged = false) {
        const id = newId('fil')
        const storageKey = `t/${tenantId}/2026/12/${id}`
        async function put(name: string) {
          await local.put(name, new Response(bytes).body ?? expect.unreachable('Expected fixture bytes'), { size: bytes.length, mime: 'text/plain' })
        }
        await put(storageKey)
        await pool.query(`
          INSERT INTO core.files (id,tenant_id,adapter,storage_key,name,mime,size,sha256,status,owner_type,owner_id,respondent_session_id)
          VALUES ($1,$2,'local',$3,$4,'text/plain',$5,$6,'clean','submission',$7,$8)
        `, [id, tenantId, storageKey, answer, bytes.length, 'e'.repeat(64), owner, session])
        const uploadId = staged ? newId('upl') : null
        const stagedKey = uploadId ? storageKey.replace(id, uploadId) : null
        if (stagedKey && uploadId) {
          await put(stagedKey)
          await pool.query(`
            INSERT INTO core.uploads (id,tenant_id,file_id,length,offset_bytes,owner_session_id,metadata,expires_at)
            VALUES ($1,$2,$3,$4,$4,$5,$6,now() + interval '1 day')
          `, [uploadId, tenantId, id, bytes.length, session, { name: answer }])
        }
        return { id, storageKey, stagedKey }
      }
      const firstFile = await attachment(selected, exclusive, true)
      const nextFile = await attachment(second, shared)
      const otherFile = await attachment(retained, shared)
      const orderedFiles = [firstFile, nextFile].sort((a, b) => a.id.localeCompare(b.id))
      const [removedFirst, stopAt] = orderedFiles
      if (!removedFirst || !stopAt) expect.unreachable('Expected two approved files')
      let available = false
      let verifiedPlacementLock = false
      let checkPlacementLock = false
      const deleted: string[] = []
      const storage = { name: 'local', driver: { ...local, async delete(object: string) {
        if (!available && object === stopAt.storageKey) throw new Error('Temporary object store failure')
        if (checkPlacementLock && object === stopAt.storageKey) {
          await expect(pool.transaction(tx => tx.query('SELECT id FROM core.tenants WHERE id = $1 FOR UPDATE NOWAIT', [tenantId])))
            .rejects.toMatchObject({ code: '55P03' })
          verifiedPlacementLock = true
        }
        deleted.push(object)
        await local.delete(object)
      } } }

      const app = createHttpApp({ version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions, resolvePermissions }) },
        routes: [...createPrivacyRequestRoutes(kernel, key, secrets), ...createPrivacyErasureRoutes(kernel, key, secrets),
          ...createFileAccessRoutes({ database, kernel, storage, masterKey: key, publicUrl: origin })] })
      const request = (suffix: string, method = 'GET', extra: Record<string, string> = {}, body?: object) =>
        app.fetch(new Request(origin + suffix, { method, headers: { cookie, 'x-wf-csrf': csrfToken, ...extra },
          ...(body && { body: JSON.stringify(body) }) }))
      const enable = (enabled: boolean) => pool.query('UPDATE core.roles SET permissions = $3 WHERE tenant_id = $1 AND id = $2',
        [tenantId, roleId, enabled ? ['gdpr:manage', 'submissions:read'] : ['submissions:read']])
      await enable(true)
      const created = await request(path, 'POST', { 'content-type': 'application/json', 'idempotency-key': 'erasure-fixture' }, { kind: 'erase', email })
      expect(created.status).toBe(201)
      const { id } = privacyRequestSchema.parse(await created.json())
      const scopePath = `${path}/${id}/erase-scope`
      const approve = (tag: string) => request(`${path}/${id}/erase`, 'POST', { 'if-match': tag })
      const preview = async (count: number, resume = false) => {
        const result = await request(scopePath)
        expect(result.status).toBe(200)
        expect(privacyErasureScopeSchema.parse(await result.json())).toEqual({ count, resume })
        return result.headers.get('etag') ?? expect.unreachable('Expected erasure ETag')
      }
      const [manager] = await pool.query("SELECT id FROM core.users WHERE email = 'editor@example.test'")
      const holdActor = typeof manager?.id === 'string' ? manager.id : expect.unreachable('Expected an erasure reviewer')
      const hold = async (type: 'form' | 'submission', subject: string) => {
        const holdId = newId('lhd')
        await pool.query(`
          INSERT INTO core.legal_holds (id,tenant_id,subject_type,subject_id,created_by,reason)
          VALUES ($1,$2,$3,$4,$5,'Private case review')
        `, [holdId, tenantId, type, subject, holdActor])
        return holdId
      }
      const release = (holdId: string) => pool.query(`
        UPDATE core.legal_holds SET released_at = clock_timestamp(), released_by = $3 WHERE tenant_id = $1 AND id = $2
      `, [tenantId, holdId, holdActor])
      const previousTag = await preview(2)
      await pool.query('UPDATE core.submissions SET updated_at = clock_timestamp() WHERE tenant_id = $1 AND id = $2', [tenantId, selected])
      expect((await approve(previousTag)).status).toBe(409)
      expect(await pool.query('SELECT submission_id FROM core.gdpr_erase_targets WHERE tenant_id = $1', [tenantId])).toEqual([])
      const currentTag = await preview(2)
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
      let probeHolds = false
      const job = createPrivacyErasureJob({ database, storage, kernel: { events: Object.assign(Object.create(kernel.events), {
        outbox: Object.assign(Object.create(outbox), {
          transaction: ((origin, run) => outbox.transaction(origin, tx => run({ ...tx, async query(statement, parameters) {
            if (probeHolds && !lateHolds && statement.includes('FROM core.gdpr_erase_targets e JOIN')) await expectHoldToWait(formId, selected)
            return tx.query(statement, parameters)
          } }))) satisfies typeof outbox.transaction,
        }),
      }) } })
      async function currentJob() {
        const [row] = await pool.query('SELECT erase_event_id FROM core.gdpr_requests WHERE tenant_id = $1 AND id = $2', [tenantId, id])
        return { tenantId, requestId: id, eventId: row?.erase_event_id }
      }
      const placeTenant = (placement: string) => pool.query('UPDATE core.tenants SET db_target = $2 WHERE id = $1', [tenantId, placement])
      const requestState = () => pool.query('SELECT status, erase_applied_at FROM core.gdpr_requests WHERE tenant_id = $1 AND id = $2', [tenantId, id])
      const approvalHold = await hold('submission', selected)
      const heldApproval = await approve(currentTag)
      expect(heldApproval.status).toBe(409)
      expect(await heldApproval.json()).toMatchObject({ code: 'conflict.legal_hold' })
      expect(await pool.query('SELECT submission_id FROM core.gdpr_erase_targets WHERE tenant_id = $1', [tenantId])).toEqual([])
      await release(approvalHold)
      expect((await approve(currentTag)).status).toBe(202)
      const revokedJob = await currentJob()
      await enable(false)
      expect((await request(scopePath)).status).toBe(403)
      await job.handle(revokedJob, signal)
      expect(await pool.query('SELECT anonymized_at FROM core.submissions WHERE tenant_id = $1 AND id = $2', [tenantId, selected])).toEqual([{ anonymized_at: null }])
      await enable(true)
      expect((await approve(await preview(2))).status).toBe(202)
      const changedJob = await currentJob()
      await pool.query('UPDATE core.submissions SET updated_at = clock_timestamp() WHERE tenant_id = $1 AND id = $2', [tenantId, second])
      await job.handle(changedJob, signal)
      expect(await pool.query('SELECT status, erase_applied_at FROM core.gdpr_requests WHERE tenant_id = $1 AND id = $2', [tenantId, id]))
        .toEqual([{ status: 'failed', erase_applied_at: null }])
      expect((await approve(await preview(2))).status).toBe(202)
      const queuedHold = await hold('form', formId)
      await job.handle(await currentJob(), signal)
      expect(await pool.query('SELECT status, erase_applied_at FROM core.gdpr_requests WHERE tenant_id = $1 AND id = $2', [tenantId, id]))
        .toEqual([{ status: 'failed', erase_applied_at: null }])
      await release(queuedHold)
      expect((await approve(await preview(2))).status).toBe(202)
      await job.handle(revokedJob, signal)
      const late = await submit(4, email, shared)
      const active = await currentJob()
      await placeTenant('dedicated:privacy-fixture')
      try {
        await job.handle(active, signal)
        await job.markExhausted(active)
        expect(await requestState()).toEqual([{ status: 'processing', erase_applied_at: null }])
        expect(deleted).toEqual([])
      } finally { await placeTenant('shared') }
      expect(await database.withTenant(newId('tnt'), tx => tx.query('SELECT core.apply_privacy_erasure($1,$2,$3) AS applied',
        [tenantId, id, typeof active.eventId === 'string' ? active.eventId : expect.unreachable('Expected the erasure event')]))).toEqual([{ applied: false }])
      probeHolds = true
      await expect(job.handle(active, signal)).rejects.toThrow('Temporary object store failure')
      expect(lateHolds).toBe(1)
      expect(await pool.query('SELECT submission_id FROM core.submission_insights WHERE tenant_id = $1', [tenantId]))
        .toEqual([{ submission_id: retained }])
      expect(await local.head(removedFirst.storageKey)).toBeNull()
      expect(await local.head(stopAt.storageKey)).not.toBeNull()
      await placeTenant('dedicated:privacy-fixture')
      try {
        available = true
        await job.handle(active, signal)
        await job.markExhausted(active)
        expect(await local.head(stopAt.storageKey)).not.toBeNull()
        expect(await requestState()).toEqual([{ status: 'processing', erase_applied_at: expect.any(Date) }])
      } finally { await placeTenant('shared') }
      expect((await request(`/api/v1/files/${stopAt.id}/url`)).status).toBe(404)
      expect(await secrets.get({ tenantId, owner: 'core-gdpr', name: id })).toBeNull()
      const rows = await pool.query(`
        SELECT id,"values",respondent_email,session_id,anonymized_at IS NOT NULL AS anonymized
        FROM core.submissions WHERE tenant_id = $1 ORDER BY number
      `, [tenantId])
      expect(rows).toEqual([
        { id: selected, values: { contact: null, private: null }, respondent_email: null, session_id: null, anonymized: true },
        { id: second, values: { contact: null, private: null }, respondent_email: null, session_id: null, anonymized: true },
        { id: retained, values: { contact: 'other@example.test', private: answer }, respondent_email: null, session_id: shared, anonymized: false },
        { id: late, values: { contact: email, private: answer }, respondent_email: null, session_id: shared, anonymized: false },
      ])
      for (const table of ['core.respondent_drafts', 'core.respondent_verifications']) {
        expect(await pool.query(`SELECT session_id FROM ${table} WHERE tenant_id = $1`, [tenantId])).toEqual([{ session_id: shared }])
      }
      expect(await pool.query('SELECT note FROM core.submission_correction_requests WHERE tenant_id = $1', [tenantId])).toEqual([])
      expect(await pool.query("SELECT data FROM core.submission_events WHERE tenant_id = $1 AND type = 'note'", [tenantId])).toEqual([{ data: {} }])
      for (const copies of [
        await pool.query('SELECT payload FROM core.outbox WHERE tenant_id = $1 AND id = $2', [tenantId, submissionEvent.id]),
        await pool.query('SELECT event FROM core.event_deliveries WHERE tenant_id = $1 AND event_id = $2', [tenantId, submissionEvent.id]),
        await pool.query("SELECT data FROM pgboss.job WHERE name = 'evt.fixture'"),
      ]) {
        expect(JSON.stringify(copies)).not.toContain(email)
        expect(JSON.stringify(copies)).not.toContain(answer)
      }
      const delivered = vi.fn()
      const registration = kernel.events.consumers.registerCore('submission.created', 'erasure-fixture', async event => { delivered(event.data) })
      const deliveries = new EventDeliveries(database, new EventProcessor(outbox, kernel.events.consumers), queue)
      expect(await deliveries.handle(registration.id, { event: submissionEvent })).toBe('consumed')
      expect(delivered).toHaveBeenCalledExactlyOnceWith({ formId, versionId, number: 1, values: {}, meta: {} })
      await job.markExhausted(active)
      const retryTag = await preview(2, true)
      expect((await approve(retryTag)).status).toBe(202)
      const resumeHold = await hold('submission', second)
      available = true
      await job.handle(await currentJob(), signal)
      expect(await local.head(stopAt.storageKey)).not.toBeNull()
      expect(await pool.query('SELECT status FROM core.gdpr_requests WHERE tenant_id = $1 AND id = $2', [tenantId, id])).toEqual([{ status: 'failed' }])
      await release(resumeHold)
      expect((await approve(await preview(2, true))).status).toBe(202)
      checkPlacementLock = true
      await job.handle(await currentJob(), signal)
      expect(verifiedPlacementLock).toBe(true)
      expect(deleted.filter(object => object === removedFirst.storageKey)).toHaveLength(1)
      expect(await local.head(stopAt.storageKey)).toBeNull()
      if (firstFile.stagedKey) expect(await local.head(firstFile.stagedKey)).toBeNull()
      expect(await local.head(otherFile.storageKey)).not.toBeNull()
      expect(await pool.query('SELECT status FROM core.gdpr_requests WHERE tenant_id = $1 AND id = $2', [tenantId, id])).toEqual([{ status: 'completed' }])
      expect(await pool.query('SELECT submission_id FROM core.gdpr_erase_targets WHERE tenant_id = $1', [tenantId])).toEqual([])
      expect(await pool.query("SELECT data FROM core.audit_log WHERE tenant_id = $1 AND subject_id = $2 AND action = 'gdpr.request.completed'", [tenantId, id]))
        .toEqual([{ data: {} }])
      expect(await pool.query("SELECT data FROM core.audit_log WHERE tenant_id = $1 AND subject_id = $2 AND action = 'legal_hold.removal_blocked'", [tenantId, id]))
        .toEqual(Array.from({ length: 3 }, () => ({ data: { operation: 'gdpr_erasure' } })))
    } finally {
      await queue.close()
      await kernel.stop()
      await rm(directory, { recursive: true, force: true })
    }
  })
}, 30_000)

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('anonymizes only the authorized scope of an assigned response database',
  { timeout: 35_000 }, async () => {
    await withTestDatabase(async ({ pool: source }) => withTestDatabase(async ({ pool: target }) => {
      await Promise.all([runCoreMigrations(source), runCoreMigrations(target)])
      const masterKey = Buffer.alloc(32, 138)
      const { database: primary, tenantId, formId, roleId, cookie, csrfToken } = await seedRealtimeForm(source, masterKey)
      const [form] = await source.query('SELECT workspace_id, created_by FROM core.forms WHERE tenant_id = $1 AND id = $2', [tenantId, formId])
      const workspace = typeof form?.workspace_id === 'string' ? form.workspace_id : expect.unreachable('Expected fixture workspace')
      const actor = typeof form?.created_by === 'string' ? form.created_by : expect.unreachable('Expected fixture owner')
      const reference = 'privacy-erasure'
      const assign = (next: string) => source.query('UPDATE core.tenants SET db_target = $2 WHERE id = $1', [tenantId, next])
      await assign('dedicated:' + reference)
      await source.query("UPDATE core.roles SET permissions = ARRAY['gdpr:manage'] WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
      await target.query("INSERT INTO core.plans (id,name,limits) VALUES ('realtime-test','Assigned','{}')")
      await target.query("INSERT INTO core.tenants (id,slug,name,plan_id,status) VALUES ($1,'assigned','Assigned','realtime-test','active')", [tenantId])
      await target.query('INSERT INTO core.dedicated_database_owner (tenant_id, target_ref) VALUES ($1,$2)', [tenantId, reference])
      await target.query("INSERT INTO core.workspaces (id,tenant_id,name) VALUES ($1,$2,'Assigned')", [workspace, tenantId])
      const base = emptySchema('en')
      const node = newId('nd')
      const schema = { ...base, pages: base.pages.map(page => ({ ...page, children: [node] })),
        nodes: { [node]: { id: node, kind: 'field', type: 'core-fields/email', key: 'contact', typeVersion: 1, props: {}, layout: { span: 12 } } } }
      await target.query(`INSERT INTO core.forms (id,tenant_id,workspace_id,slug,title,status,draft_schema,created_by)
        VALUES ($1,$2,$3,'assigned-form','Assigned form','published',$4,$5)`, [formId, tenantId, workspace, schema, actor])
      const [version, selected, unaffected] = [newId('fv'), newId('sub'), newId('sub')]
      for (const pool of [source, target]) {
        await pool.query(`INSERT INTO core.form_versions (id,tenant_id,form_id,version,schema,schema_hash,plugin_lock,draft_rev,published_by)
          VALUES ($1,$2,$3,1,$4,'fixture','{}',0,$5)`, [version, tenantId, formId, schema, actor])
        await pool.query(`INSERT INTO core.submissions (id,tenant_id,form_id,form_version_id,number,values,meta)
          VALUES ($5,$1,$2,$3,1,$4,'{}'), ($6,$1,$2,$3,2,'{"contact":"other@example.test"}','{}')`,
        [tenantId, formId, version, { contact: email }, selected, unaffected])
      }
      const directory = await mkdtemp(join(tmpdir(), 'wrongform-assigned-erasure-'))
      const kernel = await createWrongformKernel({ directory, database: primary, plugins: [],
        secretKeys: new SecretKeyRing(1, [{ version: 1, key: masterKey }]), hookLogger: { warn() {}, error() {} } })
      try {
        const database = identityDatabase(target, ['jobs'])
        const content: Pick<TenantContentRouter, 'read' | 'write'> = {
          read: (id, _, run) => database.withTenant(id, run, { snapshot: true }),
          write: (id, _, run) => database.withTenant(id, run),
        }
        const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Expected authorization')
        const secrets = kernel.secrets ?? expect.unreachable('Expected an encrypted address store')
        const sessions = createIdentitySessions(primary, { masterKey })
        const app = createHttpApp({ version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
          security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions, resolvePermissions }) },
          routes: [...createPrivacyRequestRoutes(kernel, masterKey, secrets, content), ...createPrivacyErasureRoutes(kernel, masterKey, secrets, content)] })
        const call = (path: string, method = 'GET', headers: Record<string, string> = {}, body?: object) =>
          app.fetch(new Request(origin + path, { method, headers: { cookie, 'x-wf-csrf': csrfToken, ...headers },
            ...(body && { body: JSON.stringify(body) }) }))
        const recorded = await call(path, 'POST', { 'content-type': 'application/json', 'idempotency-key': 'assigned-erasure' }, { kind: 'erase', email })
        expect(recorded.status).toBe(201)
        const { id: requestId } = privacyRequestSchema.parse(await recorded.json())
        const review = path + '/' + requestId + '/erase-scope'
        const approve = path + '/' + requestId + '/erase'
        const scope = await call(review)
        expect(scope.status).toBe(200)
        expect(await scope.json()).toMatchObject({ count: 1, resume: false })
        const etag = scope.headers.get('etag') ?? expect.unreachable('Expected an erasure scope tag')
        const hold = newId('lhd')
        await target.query(`INSERT INTO core.legal_holds (id,tenant_id,subject_type,subject_id,created_by,reason)
          VALUES ($1,$2,'submission',$3,$4,'Synthetic legal hold')`, [hold, tenantId, selected, actor])
        expect((await call(approve, 'POST', { 'if-match': etag })).status).toBe(409)
        expect(await source.query("SELECT action FROM core.audit_log WHERE tenant_id = $1 AND subject_id = $2", [tenantId, requestId]))
          .toEqual([{ action: 'legal_hold.removal_blocked' }])
        await target.query('UPDATE core.legal_holds SET released_at = now(), released_by = $3 WHERE tenant_id = $1 AND id = $2', [tenantId, hold, actor])
        expect((await call(approve, 'POST', { 'if-match': etag })).status).toBe(202)
        const [event] = await target.query("SELECT id FROM core.outbox WHERE tenant_id = $1 AND type = 'core.gdpr.erase_requested'", [tenantId])
        const eventId = typeof event?.id === 'string' ? event.id : expect.unreachable('Expected erasure event')
        const address = { tenantId, owner: 'core-gdpr', name: requestId }
        expect(await secrets.get(address)).toBe(email)
        const fileId = newId('fil')
        const storageKey = `t/${tenantId}/2026/12/${fileId}`
        const local = createLocalStorage(directory)
        const bytes = new TextEncoder().encode(answer)
        await local.put(storageKey, new Response(bytes).body ?? expect.unreachable('Expected file bytes'), { size: bytes.length, mime: 'text/plain' })
        await target.query(`INSERT INTO core.files (id,tenant_id,adapter,storage_key,name,mime,size,sha256,status,owner_type,owner_id)
          VALUES ($1,$2,'local',$3,'details.txt','text/plain',$4,repeat('a',64),'clean','submission',$5)`,
        [fileId, tenantId, storageKey, bytes.length, selected])
        const remove = vi.fn<(key: string) => Promise<void>>().mockRejectedValueOnce(new Error('Synthetic object-store interruption'))
          .mockImplementation(key => local.delete(key))
        let addressStoreAvailable = false
        const canonical: DatabasePools = {
          ...primary,
          withTenant: (id, run, options) => primary.withTenant(id, tx => run({
            async query(statement, parameters) {
              if (!addressStoreAvailable && statement.includes('DELETE FROM core.secrets')) throw new Error('Synthetic address-store interruption')
              return tx.query(statement, parameters)
            },
          }), options),
        }
        const job = createPrivacyErasureJob({ database, kernel, storage: { name: 'local', driver: { ...local, delete: remove } },
          assignment: { primary: canonical, tenantId, reference } })
        const handle = () => job.handle({ tenantId, requestId, eventId }, signal)
        await expect(database.withTenant(tenantId, tx => tx.query('SELECT core.apply_assigned_privacy_erasure($1,$2,$3,$4,$5)',
          [tenantId, requestId, eventId, reference, actor]))).rejects.toMatchObject({ code: '42501' })
        const values = (pool: typeof source, id: string) => pool.query('SELECT values FROM core.submissions WHERE tenant_id = $1 AND id = $2', [tenantId, id])
        await assign('shared')
        await handle()
        expect(await values(target, selected)).toEqual([{ values: { contact: email } }])
        expect(await secrets.get(address)).toBe(email)
        await assign('dedicated:' + reference)
        await expect(handle()).rejects.toThrow('Synthetic address-store interruption')
        expect(await values(target, selected)).toEqual([{ values: { contact: null } }])
        expect(await secrets.get(address)).toBe(email)
        expect(remove).not.toHaveBeenCalled()
        addressStoreAvailable = true
        await expect(handle()).rejects.toThrow('Synthetic object-store interruption')
        expect(await values(target, selected)).toEqual([{ values: { contact: null } }])
        expect(await local.head(storageKey)).not.toBeNull()
        expect(await secrets.get(address)).toBeNull()
        // A suspended organization can still see that its request stopped.
        for (const pool of [source, target]) await pool.query("UPDATE core.tenants SET status = 'suspended' WHERE id = $1", [tenantId])
        await job.markExhausted({ tenantId, requestId, eventId })
        expect(await target.query('SELECT status FROM core.gdpr_requests WHERE tenant_id = $1 AND id = $2', [tenantId, requestId]))
          .toEqual([{ status: 'failed' }])
        for (const pool of [source, target]) await pool.query("UPDATE core.tenants SET status = 'active' WHERE id = $1", [tenantId])
        await target.query("UPDATE core.gdpr_requests SET status = 'processing', completed_at = NULL WHERE tenant_id = $1 AND id = $2", [tenantId, requestId])
        await handle()
        await handle()
        expect(remove).toHaveBeenCalledTimes(2)
        expect(await local.head(storageKey)).toBeNull()
        expect(await values(target, unaffected)).toEqual([{ values: { contact: 'other@example.test' } }])
        expect(await values(source, selected)).toEqual([{ values: { contact: email } }])
        expect(await target.query('SELECT status FROM core.gdpr_requests WHERE tenant_id = $1 AND id = $2', [tenantId, requestId]))
          .toEqual([{ status: 'completed' }])
        expect(await target.query("SELECT payload->'actor' AS actor FROM core.outbox WHERE tenant_id = $1 AND type = 'gdpr.request.completed'", [tenantId]))
          .toEqual([{ actor: { type: 'user', id: actor } }])
        const replay = await call(path, 'POST', { 'content-type': 'application/json', 'idempotency-key': 'assigned-erasure' }, { kind: 'erase', email })
        expect(replay.status).toBe(201)
        expect(await replay.json()).toMatchObject({ id: requestId })
        expect(await secrets.get(address)).toBeNull()
      } finally {
        try { await kernel.stop() } finally { await rm(directory, { recursive: true, force: true }) }
      }
    }))
  })
