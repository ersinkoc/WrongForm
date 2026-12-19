import { createHash, randomBytes } from 'node:crypto'
import { v } from '@oxog/vld'
import { createWrongformKernel, emptySchema, EventProcessor, newId, Outbox, runCoreMigrations, SecretKeyRing } from '@wrongform/kernel'
import type { DatabasePool, JobPayload, QueueSendOptions } from '@wrongform/kernel'
import { createGoogleSheetsDeliveryJob, createGoogleSheetsDeliveryTransport, googleSheetsDeliveryConsumer, registerGoogleSheetsDelivery, startGoogleSheetsDeliveryWorker } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { identityDatabase } from './identity-test-fixture.js'
import { PostgresJobQueue } from './pg-boss.js'
import { withTestDatabase } from './test-database.js'

const origin = 'https://sheets-worker.example.test'
const spreadsheetId = 'expense-register'
const sheetId = 7
const cellData = v.object({ updateCells: v.object({ rows: v.array(v.object({ values: v.array(v.object({
  userEnteredValue: v.object({ stringValue: v.string() }),
})) })) }) })
const rowMetadata = v.object({ createDeveloperMetadata: v.object({ developerMetadata: v.object({ metadataId: v.number() }) }) })

function withDeliveryDatabases(placement: 'shared' | 'assigned', run: (authorityPool: DatabasePool, contentPool: DatabasePool,
  url: string) => Promise<void>) {
  return withTestDatabase(({ pool, url }) => placement === 'shared' ? run(pool, pool, url)
    : withTestDatabase(target => run(pool, target.pool, target.url)))
}

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1').each(['shared', 'assigned'] as const)(
  'replays Google Sheets delivery in %s storage after throttling and a lost write response', { timeout: 35_000 }, async placement => {
    await withDeliveryDatabases(placement, async (authorityPool, pool, url) => {
      await runCoreMigrations(authorityPool)
      if (pool !== authorityPool) await runCoreMigrations(pool)
      const masterKey = randomBytes(32)
      const { database: primary, tenantId, formId } = await seedRealtimeForm(authorityPool, masterKey)
      const reference = 'sheets-fixture'
      const assignment = placement === 'assigned' ? { primary, tenantId, reference } : undefined
      const database = assignment ? identityDatabase(pool) : primary
      if (assignment) {
        const [original] = await authorityPool.query('SELECT workspace_id FROM core.forms WHERE tenant_id = $1 AND id = $2', [tenantId, formId])
        const workspaceId = v.string().parse(original?.workspace_id)
        await authorityPool.query('UPDATE core.tenants SET db_target = $2 WHERE id = $1', [tenantId, 'dedicated:' + reference])
        await pool.query("INSERT INTO core.plans (id, name, limits) VALUES ('realtime-test', 'Assigned', '{}')")
        await pool.query("INSERT INTO core.tenants (id, slug, name, status, plan_id) VALUES ($1,'assigned','Assigned','active','realtime-test')", [tenantId])
        await pool.query("INSERT INTO core.workspaces (id, tenant_id, name) VALUES ($1,$2,'Assigned')", [workspaceId, tenantId])
        await pool.query(`
          INSERT INTO core.forms (id, tenant_id, workspace_id, title, slug, status, draft_schema, created_by)
          VALUES ($1,$2,$3,'Assigned','assigned','draft',$4,'fixture')
        `, [formId, tenantId, workspaceId, emptySchema('en')])
      }
      const secretKeys = new SecretKeyRing(1, [{ version: 1, key: masterKey }])
      const kernel = await createWrongformKernel({ directory: process.cwd(), database: primary, secretKeys, plugins: [], hookLogger: { warn() {}, error() {} } })
      try {
        const { consumers } = kernel.events
        const outbox = assignment ? new Outbox(database, kernel.events.catalog) : kernel.events.outbox
        if (!outbox || !kernel.secrets) expect.unreachable('Expected the database event infrastructure')
        const secrets = kernel.secrets
        const publicationId = newId('fv')
        const submissionId = newId('sub')
        const pageId = newId('pg')
        const titleId = newId('nd')
        const secretId = newId('nd')
        const field = { kind: 'field', type: 'core-fields/text', typeVersion: 1, props: {}, layout: { span: 12 } }
        const form = { ...emptySchema('en'), pages: [{ id: pageId, children: [titleId, secretId] }],
          nodes: { [titleId]: { ...field, id: titleId, key: 'title' }, [secretId]: { ...field, id: secretId, key: 'private', sensitive: true } } }
        await pool.query(`
          INSERT INTO core.form_versions (id, tenant_id, form_id, version, schema, schema_hash, plugin_lock, draft_rev, published_by)
          SELECT $3, tenant_id, id, 1, $4, 'fixture', '{}', 0, created_by FROM core.forms WHERE tenant_id = $1 AND id = $2
        `, [tenantId, formId, publicationId, form])
        await pool.query("UPDATE core.forms SET current_version_id = $3, status = 'published' WHERE tenant_id = $1 AND id = $2", [tenantId, formId, publicationId])
        await pool.query(`
          INSERT INTO core.submissions (id, tenant_id, form_id, form_version_id, number, status, "values", meta)
          VALUES ($1,$2,$3,$4,1,'new',$5,'{}')
        `, [submissionId, tenantId, formId, publicationId, { title: '=literal', private: 'private-fixture' }])
        const connectionRevision = randomBytes(32).toString('base64url')
        const clientId = 'fixture-client'
        const clientSecret = 'fixture-secret'
        const configurationBinding = createHash('sha256').update(JSON.stringify([origin, clientId, clientSecret])).digest('hex')
        await secrets.put({ tenantId, owner: 'sheets-google', name: 'connection' },
          JSON.stringify({ spreadsheetId, refreshToken: 'original-refresh', revision: connectionRevision, configurationBinding }))
        await authorityPool.query(`
          INSERT INTO core.google_sheets_form_mappings (tenant_id, form_id, publication_id, spreadsheet_id, connection_revision, sheet_id, field_ids, enabled)
          VALUES ($1, $2, $3, $4, $5, $6, $7::text[], true)
        `, [tenantId, formId, publicationId, spreadsheetId, connectionRevision, sheetId, [titleId]])

        let attempts = 0
        let providerStatus: 429 | 403 | undefined
        let reservedId: number | undefined
        let savedCells: string[] = []
        const refreshTokens: string[] = []
        const transport = createGoogleSheetsDeliveryTransport(origin, { clientId, clientSecret, net: {
          async fetch(input, init) {
            const url = new URL(String(input))
            if (url.hostname === 'oauth2.googleapis.com') {
              refreshTokens.push(new URLSearchParams(String(init?.body)).get('refresh_token') ?? '')
              return Response.json({ access_token: 'fixture-access', refresh_token: 'rotated-refresh', token_type: 'Bearer', expires_in: 3600,
                scope: 'https://www.googleapis.com/auth/drive.file' })
            }
            expect(url.pathname.startsWith('/v4/spreadsheets/' + spreadsheetId)).toBe(true)
            if (url.pathname.includes('/developerMetadata/')) {
              if (providerStatus) return new Response('provider-fixture-private-data', { status: providerStatus })
              if (attempts === 0) { attempts++; return new Response(null, { status: 429 }) }
              if (reservedId === undefined) return new Response(null, { status: 404 })
              expect(url.pathname).toBe(`/v4/spreadsheets/${spreadsheetId}/developerMetadata/${reservedId}`)
              return Response.json({ metadataId: reservedId, metadataKey: 'wrongform.submission', metadataValue: submissionId,
                visibility: 'PROJECT', location: { locationType: 'ROW', dimensionRange: { sheetId, dimension: 'ROWS', startIndex: 1, endIndex: 2 } } })
            }
            const raw: unknown = JSON.parse(String(init?.body))
            if (url.pathname.endsWith(':batchUpdate')) {
              expect(reservedId).toBeUndefined()
              const { requests } = v.object({ requests: v.tuple([v.unknown(), cellData, rowMetadata]) }).parse(raw)
              savedCells = requests[1].updateCells.rows[0]?.values.map(value => value.userEnteredValue.stringValue) ?? []
              reservedId = requests[2].createDeveloperMetadata.developerMetadata.metadataId
              throw new Error('The reply was lost after the spreadsheet wrote the row')
            }
            expect(url.pathname).toContain('batchUpdateByDataFilter')
            const { data } = v.object({ data: v.tuple([v.object({ values: v.tuple([v.array(v.string())]) })]) }).parse(raw)
            savedCells = data[0].values[0]
            return Response.json({ spreadsheetId, totalUpdatedRows: 1 })
          },
        } })
        const jobs: JobPayload[] = []
        const queued: { name: string; options: QueueSendOptions }[] = []
        const queue = { async send(name: string, payload: JobPayload, options: QueueSendOptions) {
          jobs.push(payload)
          queued.push({ name, options })
          return 'fixture-job'
        } }
        registerGoogleSheetsDelivery(consumers, assignment ? { async send() { return expect.unreachable('Used the authority queue instead of the assigned queue') } } : queue)
        const processor = new EventProcessor(outbox, consumers, undefined, assignment?.primary, assignment && queue)
        const emit = (type: 'submission.created' | 'submission.updated', at = new Date(Date.now() + 10)) =>
          outbox.transaction({ tenantId, requestId: newId('req'), actor: { kind: 'system' }, now: at },
            tx => tx.emit(type, type === 'submission.created' ? { formId, versionId: publicationId, number: 1, values: { title: 'stale-event' }, meta: {} }
              : { by: 'admin', changedKeys: ['title'] }, { subject: { type: 'submission', id: submissionId } }))
        await processor.consume(googleSheetsDeliveryConsumer, await emit('submission.created', new Date(0)))
        expect(jobs).toHaveLength(0)
        const created = await emit('submission.created')
        await processor.consume(googleSheetsDeliveryConsumer, created)
        await processor.consume(googleSheetsDeliveryConsumer, created)
        expect(jobs).toHaveLength(1)
        expect(queued[0]?.options).toMatchObject({ deadLetter: 'core.googleSheetsDelivery.fail', retryLimit: 12 })
        expect(Object.keys(jobs[0] ?? {}).sort()).toEqual(['eventId', 'formId', 'mappingRevision', 'submissionId', 'tenantId'])
        const job = createGoogleSheetsDeliveryJob({ database, secrets, transport, ...(assignment && { assignment }) })
        const run = job.handle
        const signal = AbortSignal.timeout(10_000)
        await expect(run(jobs[0], signal)).rejects.toThrow()
        const [reservation] = await authorityPool.query('SELECT metadata_id FROM core.google_sheets_row_reservations WHERE tenant_id = $1 AND submission_id = $2', [tenantId, submissionId])
        expect(reservation?.metadata_id).toEqual(expect.any(Number))
        expect(refreshTokens).toEqual(['original-refresh'])
        await expect(run(jobs[0], signal)).rejects.toThrow()
        expect(reservedId).toBe(reservation?.metadata_id)
        expect(savedCells).toEqual([submissionId, '=literal'])
        await run(jobs[0], signal)
        expect(refreshTokens).toEqual(['original-refresh', 'rotated-refresh', 'rotated-refresh'])

        await pool.query('UPDATE core.submissions SET "values" = $3 WHERE tenant_id = $1 AND id = $2', [tenantId, submissionId, { title: 'Edited answer' }])
        await processor.consume(googleSheetsDeliveryConsumer, await emit('submission.updated'))
        expect(jobs).toHaveLength(2)
        await run(jobs[1], signal)
        await run(jobs[0], signal)
        expect(savedCells).toEqual([submissionId, 'Edited answer'])
        const exhausted = await emit('submission.updated')
        await processor.consume(googleSheetsDeliveryConsumer, exhausted)
        const delivery = jobs.at(-1) ?? expect.unreachable('Missing delivery payload')
        const { name, options } = queued.at(-1) ?? expect.unreachable('Missing queued delivery')
        const broker = new PostgresJobQueue(url, () => expect.unreachable('Sheets queue failed'))
        const auditFailures = () => authorityPool.query(`
          SELECT subject_id, data FROM core.audit_log WHERE tenant_id = $1 AND action = 'integration.google_sheets_delivery_failed' ORDER BY seq
        `, [tenantId])
        const expectedFailure = [{ subject_id: submissionId, data: { eventId: exhausted.id, reason: 'retry_exhausted' } }]
        const failureStages: string[] = []
        await broker.start()
        try {
          const stop = await startGoogleSheetsDeliveryWorker(broker, job, stage => { failureStages.push(stage) })
          try {
            providerStatus = 429
            expect(await broker.send(name, delivery, { ...options, retryLimit: 0 })).toEqual(expect.any(String))
            await expect.poll(auditFailures, { timeout: 12_000 }).toEqual(expectedFailure)
            expect(failureStages).toEqual(['write'])
            const refreshCount = refreshTokens.length
            await Promise.all([job.markExhausted(delivery), job.markExhausted(delivery)])
            expect(refreshTokens).toHaveLength(refreshCount)
            expect(await auditFailures()).toEqual(expectedFailure)
            expect(savedCells).toEqual([submissionId, 'Edited answer'])
          } finally { await stop() }
        } finally { await broker.close() }
        const refused = await emit('submission.updated')
        await processor.consume(googleSheetsDeliveryConsumer, refused)
        const refusedDelivery = jobs.at(-1) ?? expect.unreachable('Missing refused delivery payload')
        providerStatus = 403
        await run(refusedDelivery, AbortSignal.timeout(10_000))
        expectedFailure.push({ subject_id: submissionId, data: { eventId: refused.id, reason: 'provider_rejected' } })
        expect(await auditFailures()).toEqual(expectedFailure)
        const replayed = await emit('submission.updated')
        await processor.consume(googleSheetsDeliveryConsumer, replayed)
        const replayedDelivery = jobs.at(-1) ?? expect.unreachable('Missing replayed delivery payload')
        await Promise.all([job.markExhausted(replayedDelivery), job.markExhausted(replayedDelivery)])
        expectedFailure.push({ subject_id: submissionId, data: { eventId: replayed.id, reason: 'retry_exhausted' } })
        expect(await auditFailures()).toEqual(expectedFailure)
        const beforePause = refreshTokens.length
        const finalSignal = AbortSignal.timeout(10_000)
        if (assignment) {
          expect(await pool.query('SELECT metadata_id FROM core.google_sheets_row_reservations')).toEqual([])
          await authorityPool.query("UPDATE core.tenants SET db_target = 'shared' WHERE id = $1", [tenantId])
          await run(jobs[1], finalSignal)
          expect(refreshTokens).toHaveLength(beforePause)
          await authorityPool.query('UPDATE core.tenants SET db_target = $2 WHERE id = $1', [tenantId, 'dedicated:' + reference])
        }
        await authorityPool.query('UPDATE core.google_sheets_form_mappings SET enabled = false, revision = revision + 1 WHERE tenant_id = $1 AND form_id = $2', [tenantId, formId])
        await run(jobs[1], finalSignal)
        await job.markExhausted(jobs[1])
        expect(refreshTokens).toHaveLength(beforePause)
        expect(await auditFailures()).toEqual(expectedFailure)
      } finally { await kernel.stop() }
    })
  })
