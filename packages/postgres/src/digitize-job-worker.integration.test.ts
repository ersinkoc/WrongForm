import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { v } from '@oxog/vld'
import { createIdentitySessions, createRateLimiter, createWrongformKernel, emptySchema, eventEnvelopeSchema, EventProcessor, newId, Outbox, runCoreMigrations } from '@wrongform/kernel'
import type { AiChatRequest, AiChunk, DatabasePool, TenantContentRouter } from '@wrongform/kernel'
import {
  createDigitizeImageRoutes, createDigitizeJobRoutes, createDigitizeJobWorker, createDigitizeSourceRoutes, createFormRoutes, createHttpApp, createLocalStorage,
  createTenantAuthenticator, registerDigitizeRequests, startDigitizeWorker,
} from '@wrongform/server'
import { createWrongformClient } from '@wrongform/sdk'
import { expect, test, vi } from 'vitest'
import { digitizeDocxFixture, digitizeDocxMime } from './digitize-test-fixtures.js'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { identityDatabase } from './identity-test-fixture.js'
import { PostgresJobQueue } from './pg-boss.js'
import { withTestDatabase } from './test-database.js'

const pdf = Buffer.from('%PDF-1.7\nSynthetic blank form\n%%EOF\n')
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR42mNgAAAAAgABSM8CqAAAAABJRU5ErkJggg==', 'base64')
const webp = Buffer.from('UklGRiQAAABXRUJQVlA4TBcAAAAvAkAAAA9wDLLr/D+Vfv5jCS84iOh/BAA=', 'base64')
const scannedPng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAIAAAASFvFNAAAAFUlEQVR4nGOUDJrMwMDAwMDAxAADABGeAQJHeJcBAAAAAElFTkSuQmCC', 'base64')
const box = { x: 0.1, y: 0.3, w: 0.4, h: 0.2 }

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1').each(['shared', 'assigned'] as const)(
  'digitizes private PDF, ordered image and DOCX jobs on the %s database', { timeout: 55_000 }, async mode => {
    await withTestDatabase(async ({ pool: source, url }) => {
      if (mode === 'shared') await exerciseDigitization(source, source, url)
      else await withTestDatabase(async ({ pool, url }) => exerciseDigitization(source, pool, url))
    })
  })

async function exerciseDigitization(source: DatabasePool, pool: DatabasePool, url: string) {
  await runCoreMigrations(source)
  if (pool !== source) await runCoreMigrations(pool)
  const masterKey = Buffer.alloc(32, 109)
  const { database, tenantId, roleId, formId, cookie, csrfToken } = await seedRealtimeForm(source, masterKey)
  const [existing] = await source.query('SELECT workspace_id FROM core.forms WHERE tenant_id = $1 AND id = $2', [tenantId, formId])
  const workspaceId = v.string().parse(existing?.workspace_id)
  const grant = (permissions: string[]) => source.query('UPDATE core.roles SET permissions = $3 WHERE tenant_id = $1 AND id = $2',
    [tenantId, roleId, permissions])
  await grant(['ai:use', 'forms:create'])
  const reference = 'digitization'
  const place = (destination: string) => source.query('UPDATE core.tenants SET db_target = $2 WHERE id = $1', [tenantId, destination])
  const assignment = pool === source ? undefined : { primary: database, tenantId, reference }
  const target = assignment ? identityDatabase(pool) : database
  let content: Pick<TenantContentRouter, 'read' | 'write'> | undefined
  if (assignment) {
    await place('dedicated:' + reference)
    await pool.query("INSERT INTO core.plans (id,name,limits) VALUES ('realtime-test','Assigned','{}')")
    await pool.query("INSERT INTO core.tenants (id,slug,name,plan_id,status) VALUES ($1,'assigned','Assigned','realtime-test','active')", [tenantId])
    await pool.query("INSERT INTO core.workspaces (id,tenant_id,name) VALUES ($1,$2,'Assigned')", [workspaceId, tenantId])
    await pool.query(`INSERT INTO core.forms (id,tenant_id,workspace_id,slug,title,status,draft_schema,created_by)
      VALUES ($1,$2,$3,'assigned-form','Assigned form','draft',$4,'fixture')`, [formId, tenantId, workspaceId, emptySchema('en')])
    const route: TenantContentRouter['write'] = async (id, authority, run) => {
      const [tenant] = await authority.query('SELECT db_target FROM core.tenants WHERE id = $1 FOR SHARE', [id])
      return tenant?.db_target === 'dedicated:' + reference ? target.withTenant(id, run) : run(authority)
    }
    content = { read: route, write: route }
  }
  await source.query(`
    INSERT INTO core.plugin_installations (plugin_id, version, trust, manifest, status, candidate_digest)
    VALUES ('pdf-chromium','0.1.0','core','{}','installed','digitize-pdf')
  `)
  await source.query("INSERT INTO core.tenant_plugins (tenant_id,plugin_id,enabled) VALUES ($1,'pdf-chromium',true)", [tenantId])
  const directory = await mkdtemp(join(tmpdir(), 'wrongform-digitize-job-'))
  const storage = { name: 'local', driver: createLocalStorage(directory) }
  const fileId = newId('fil')
  const key = `t/${tenantId}/2026/12/${fileId}`
  await storage.driver.put(key, new Response(pdf).body ?? expect.unreachable(), { size: pdf.length, mime: 'application/pdf' })
  await pool.query(`
    INSERT INTO core.files (id, tenant_id, adapter, storage_key, name, mime, size, sha256, status, owner_type, owner_id)
    VALUES ($1,$2,'local',$3,'Blank form.pdf','application/pdf',$4,$5,'clean','ai',$6)
  `, [fileId, tenantId, key, pdf.length, createHash('sha256').update(pdf).digest('hex'), workspaceId])
  const realKernel = await createWrongformKernel({ directory, database, plugins: [], hookLogger: { warn() {}, error() {} } })
  let pdfEnabled = true
  const kernel = { ...realKernel, isCurrentPlugin: (id: string, candidate: string | null) => pdfEnabled && id === 'pdf-chromium' && candidate === 'digitize-pdf',
    enabledTenantPlugins: async () => new Set(['fixture-fields', 'pdf-chromium']) }
  const rasterize = vi.fn(async () => [1, 2].map(page => ({ page, widthPt: 595, heightPt: 842, png })))
  kernel.registries.pdfRenderers.registerForReload('pdf-chromium', {
    name: 'chromium', configSchema: v.strictObject({}), render: async () => pdf, rasterize,
  })
  const field = {
    name: 'text', kind: 'field', version: 1, propsSchema: v.strictObject({}), exprType: 'string',
    ai: { description: 'Short input', digitize: { type: 'text' } },
  }
  kernel.registries.fields.registerForReload('fixture-fields', field)
  const queue = new PostgresJobQueue(url, () => {})
  const tryNextPage = new AbortController()
  const enteringSecondPage = new AbortController()
  const modelCalls: string[] = []
  const seenImages: { mime: string; sha256: string }[] = []
  const textRequests: string[] = []
  let quarantineImage: string | undefined
  let revoke = false
  let moveDuringModel = false
  const gateway = {
    async *chat(_scope: { tenantId: string }, input: AiChatRequest): AsyncGenerator<AiChunk> {
      modelCalls.push(input.feature)
      if (input.feature === 'digitize') {
        if (moveDuringModel) await place('dedicated:moved')
        const content = input.messages[1]?.content
        const image = typeof content !== 'string' ? content?.[1] : undefined
        if (image?.type === 'image') seenImages.push({ mime: image.mime, sha256: createHash('sha256').update(image.data).digest('hex') })
        if (quarantineImage) await pool.query("UPDATE core.files SET status = 'quarantined' WHERE tenant_id = $1 AND id = $2", [tenantId, quarantineImage])
        if (typeof content === 'string') textRequests.push(content)
        const instruction = typeof content !== 'string' ? content?.[0] : undefined
        const second = instruction?.type === 'text' && /^Extract page 2/u.test(instruction.text)
        if (second) {
          enteringSecondPage.abort()
          if (!tryNextPage.signal.aborted) await once(tryNextPage.signal, 'abort')
        }
        if (revoke) await grant(['forms:create'])
        yield { type: 'text', delta: JSON.stringify({ title: '', fields: [
          { label: second ? 'Notes' : 'Contact', type: 'text', box: typeof content === 'string' ? null : [100, 300, 500, 500] },
        ] }) }
      } else {
        expect(input.feature).toBe('builder.generate')
        const overview = input.messages[1]?.content
        const page = typeof overview === 'string' ? /^page (pg_[0-9A-HJKMNP-TV-Z]{1,26})/mu.exec(overview)?.[1] : undefined
        if (!page) return expect.unreachable('Expected a draft page')
        yield { type: 'toolCall', id: 'tool', name: 'propose_changes', inputDelta: JSON.stringify({
          summary: 'Contact intake', ops: [{ kind: 'node.insert', parent: { page }, index: 0, descendants: [],
            node: { id: '$new:contact', kind: 'field', type: 'fixture-fields/text', typeVersion: 1, key: 'contact',
              props: {}, label: { en: 'Contact' }, layout: { span: 12 } } }],
        }) }
      }
      yield { type: 'done' }
    },
  }
  let stop: (() => Promise<void>) | undefined
  try {
    const outbox = new Outbox(target, kernel.events.catalog)
    const processor = new EventProcessor(outbox, kernel.events.consumers, undefined, assignment?.primary, queue)
    const subscriber = registerDigitizeRequests(kernel.events.consumers, assignment
      ? { send: async () => expect.unreachable('The assigned digitization event used the primary queue') } : queue)
    await queue.start()
    const worker = createDigitizeJobWorker({ database: target, kernel, storage, gateway, ...(assignment && { assignment }) })
    let workerError: unknown
    stop = await startDigitizeWorker(queue, {
      ...worker,
      async handle(data, signal) {
        try { await worker.handle(data, signal) } catch (error) { workerError = error; throw error }
      },
    }, () => {})
    const origin = 'https://digitize-job.example.test'
    const sessions = createIdentitySessions(database, { masterKey })
    const resolvePermissions = kernel.authorization?.resolvePermissions ?? expect.unreachable()
    const authenticate = createTenantAuthenticator({ database, sessions, resolvePermissions })
    const storageOptions = { kernel, storage, scanFiles: false, content }
    const jobOptions = { kernel, authenticate, storageAvailable: true, content, pdfWorkerRendering: assignment !== undefined }
    const app = createHttpApp({
      version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
      security: { requests: kernel.requests, publicUrl: origin, authenticate },
      rateLimiter: createRateLimiter(database, { secret: masterKey }),
      routes: [...createFormRoutes(kernel, content), ...createDigitizeJobRoutes(jobOptions),
        ...createDigitizeSourceRoutes(storageOptions), ...createDigitizeImageRoutes(storageOptions)],
    })
    const fetch: typeof globalThis.fetch = async (input, init) => {
      const headers = new Headers(init?.headers)
      headers.set('Cookie', cookie)
      headers.set('Origin', origin)
      return app.fetch(new Request(new URL(String(input), origin), { ...init, headers }))
    }
    const client = createWrongformClient({ fetch, tenantId, csrfToken: () => csrfToken })
    const dispatch = async (id: string) => {
      const [row] = await pool.query(`
        SELECT payload FROM core.outbox WHERE tenant_id = $1 AND type = 'core.ai_digitize_requested' AND payload#>>'{subject,id}' = $2
      `, [tenantId, id])
      await processor.consume(subscriber.id, eventEnvelopeSchema.parse(row?.payload))
    }
    const input = { workspaceId, fileId, locale: 'en' }
    const startPdf = async (request: typeof input & { mode?: 'wizard' }, key: string) => {
      const apiRenderer = assignment ? vi.spyOn(kernel.registries.pdfRenderers, 'get').mockReturnValue(undefined) : undefined
      try { return await client.startDigitizeJob(request, key) } finally { apiRenderer?.mockRestore() }
    }
    expect(await client.digitizePdfSource(workspaceId, fileId)).toMatchObject({ fileId, status: 'clean' })
    const { id } = await startPdf(input, 'first-digitization')
    expect(await startPdf(input, 'first-digitization')).toEqual({ id, status: 'queued' })
    await expect(startPdf({ ...input, mode: 'wizard' }, 'first-digitization'))
      .rejects.toMatchObject({ code: 'conflict.idempotency_key' })
    expect(await client.digitizeJob(id)).toMatchObject({ status: 'queued', result: null })
    const stream = await client.digitizeJobEvents(id)
    expect(stream.headers.get('Cache-Control')).toContain('no-store')
    expect(stream.headers.get('Content-Type')).toContain('text/event-stream')
    const reader = stream.body?.getReader() ?? expect.unreachable()
    const decoder = new TextDecoder()
    expect(decoder.decode((await reader.read()).value)).toContain('"status":"queued"')
    await dispatch(id)
    await expect.poll(async () => {
      if (workerError) throw workerError
      return client.digitizeJob(id)
    }, { timeout: 6_000 })
      .toMatchObject({ status: 'running', processedPages: 1, totalPages: 2, result: null })
    if (!enteringSecondPage.signal.aborted) await once(enteringSecondPage.signal, 'abort', { signal: AbortSignal.timeout(6_000) })
    const running = decoder.decode((await reader.read()).value)
    const progress = running.includes('"processedPages":0') ? decoder.decode((await reader.read()).value) : running
    expect(progress).toContain('"processedPages":1')
    await reader.cancel()
    tryNextPage.abort()
    await expect.poll(async () => (await client.digitizeJob(id)).status, { timeout: 6_000 }).toBe('ready')
    const result = await client.digitizeJob(id)
    const reconnected = await (await client.digitizeJobEvents(id)).text()
    expect(reconnected).toContain('"status":"ready"')
    expect(reconnected).not.toContain('"result"')
    expect(result).toMatchObject({ processedPages: 2, totalPages: 2, result: {
      extraction: { sections: [
        { items: [{ label: 'Contact', sourceId: '1:1', origins: [{ page: 1, bbox: box }] }] },
        { items: [{ label: 'Notes', sourceId: '2:1', origins: [{ page: 2, bbox: box }] }] },
      ] },
      proposal: { type: 'proposal', base: { mode: 'single', locale: 'en' }, transaction: { source: 'ai', label: 'Contact intake' } },
    } })
    expect(JSON.stringify(result)).not.toContain(key)
    expect(JSON.stringify(result)).not.toContain('Synthetic blank form')
    expect(modelCalls).toEqual(['digitize', 'digitize', 'builder.generate'])
    expect(rasterize).toHaveBeenCalledExactlyOnceWith(new Uint8Array(pdf), { dpi: 150, maxSourcePages: 20, maxDimension: 2000 }, {}, expect.any(AbortSignal))
    expect(await pool.query('SELECT id FROM core.forms WHERE tenant_id = $1', [tenantId])).toEqual([{ id: formId }])

    const foreignWorkspace = newId('ws')
    for (const workspacePool of new Set([source, pool])) {
      await workspacePool.query("INSERT INTO core.workspaces (id, tenant_id, name) VALUES ($1,$2,'Independent workspace')", [foreignWorkspace, tenantId])
    }
    const create = { title: 'Prepared contact form', workspaceId, jobId: id }
    await expect(client.createFormFromDigitize({ ...create, workspaceId: foreignWorkspace }, 'wrong-workspace'))
      .rejects.toMatchObject({ status: 404 })
    const formLimit = (limit: number | null) => source.query(`UPDATE core.plans p SET limits = p.limits || jsonb_build_object('forms', $2::int)
      FROM core.tenants t WHERE t.plan_id = p.id AND t.id = $1`, [tenantId, limit])
    await formLimit(1)
    await expect(client.createFormFromDigitize(create, 'apply-first')).rejects.toMatchObject({ status: 402, code: 'quota.forms' })
    expect(await pool.query('SELECT applied_form_id FROM core.ai_digitize_jobs WHERE tenant_id = $1 AND id = $2', [tenantId, id]))
      .toEqual([{ applied_form_id: null }])
    await formLimit(2)
    const [created, repeated] = await Promise.all([
      client.createFormFromDigitize(create, 'apply-first'), client.createFormFromDigitize(create, 'apply-concurrent'),
    ])
    expect(created.id).toBe(repeated.id)
    await formLimit(null)
    expect(await pool.query('SELECT applied_form_id FROM core.ai_digitize_jobs WHERE tenant_id = $1 AND id = $2', [tenantId, id]))
      .toEqual([{ applied_form_id: created.id }])
    expect(await pool.query("SELECT source, kind FROM core.form_ops WHERE tenant_id = $1 AND form_id = $2", [tenantId, created.id]))
      .toEqual([{ source: 'ai', kind: 'node.insert' }])

    pdfEnabled = false
    await expect(startPdf(input, 'digitization-unavailable')).rejects.toMatchObject({ status: 503, code: 'plugin.unavailable' })
    const pngUpload = new File([scannedPng], 'page-one.png', { type: 'image/png' })
    const webpUpload = new File([webp], 'page-two.webp', { type: 'image/webp' })
    const firstImage = await client.uploadDigitizeImageSource(workspaceId, pngUpload, 'scan-png-first')
    const secondImage = await client.uploadDigitizeImageSource(workspaceId, webpUpload, 'scan-webp-second')
    const otherImage = await client.uploadDigitizeImageSource(foreignWorkspace, pngUpload, 'scan-other-workspace')
    const scan = { workspaceId, locale: 'en', imageIds: [secondImage.fileId, firstImage.fileId] }
    await expect(client.startDigitizeJob({ ...scan, imageIds: [firstImage.fileId, otherImage.fileId] }, 'scan-foreign'))
      .rejects.toMatchObject({ status: 404 })
    await expect(client.startDigitizeJob({ ...scan, imageIds: [firstImage.fileId, firstImage.fileId] }, 'scan-duplicate'))
      .rejects.toMatchObject({ status: 422 })
    const { id: scanned } = await client.startDigitizeJob(scan, 'scan-pages')
    await expect(client.startDigitizeJob({ ...scan, imageIds: scan.imageIds.toReversed() }, 'scan-pages'))
      .rejects.toMatchObject({ code: 'conflict.idempotency_key' })
    expect(await pool.query(`SELECT position, file_id FROM core.ai_digitize_image_pages
      WHERE tenant_id = $1 AND job_id = $2 ORDER BY position`, [tenantId, scanned])).toEqual([
      { position: 1, file_id: secondImage.fileId }, { position: 2, file_id: firstImage.fileId },
    ])
    await dispatch(scanned)
    await expect.poll(async () => {
      if (workerError) throw workerError
      return client.digitizeJob(scanned)
    }, { timeout: 6_000 }).toMatchObject({ status: 'ready', processedPages: 2, totalPages: 2 })
    expect(seenImages.slice(2)).toEqual([
      { mime: 'image/webp', sha256: createHash('sha256').update(webp).digest('hex') },
      { mime: 'image/png', sha256: createHash('sha256').update(scannedPng).digest('hex') },
    ])
    expect(rasterize).toHaveBeenCalledTimes(1)
    expect((await client.createFormFromDigitize({ ...create, jobId: scanned }, 'apply-scan')).id).toBeDefined()

    const document = new File([digitizeDocxFixture], 'Contact form.docx', { type: digitizeDocxMime })
    const word = await client.uploadDigitizeDocxSource(workspaceId, document, 'word-source')
    expect(await client.digitizeDocxSource(workspaceId, word.fileId)).toEqual(word)
    await expect(client.digitizeDocxSource(foreignWorkspace, word.fileId)).rejects.toMatchObject({ status: 404 })
    await expect(client.startDigitizeJob({ ...input, fileId: word.fileId }, 'word-as-pdf')).rejects.toMatchObject({ code: 'plugin.unavailable' })
    const { id: documentJob } = await client.startDigitizeJob({ workspaceId, locale: 'en', docxId: word.fileId }, 'word-text')
    await dispatch(documentJob)
    await expect.poll(async () => {
      if (workerError) throw workerError
      return client.digitizeJob(documentJob)
    }, { timeout: 6_000 }).toMatchObject({ status: 'ready', processedPages: 1, totalPages: 1, result: {
      extraction: { sections: [{ items: [{ label: 'Contact', origins: [{ page: 1 }] }] }] },
    } })
    expect(textRequests).toHaveLength(1)
    expect(textRequests[0]).toContain('Contact name')
    expect(textRequests[0]).not.toContain('Private header marker')
    expect(rasterize).toHaveBeenCalledTimes(1)
    expect((await client.createFormFromDigitize({ ...create, jobId: documentJob }, 'apply-word')).id).toBeDefined()

    const { id: blocked } = await client.startDigitizeJob(scan, 'scan-changes')
    quarantineImage = firstImage.fileId
    await dispatch(blocked)
    await expect.poll(() => pool.query('SELECT status, failure_code, result FROM core.ai_digitize_jobs WHERE tenant_id = $1 AND id = $2',
      [tenantId, blocked]), { timeout: 6_000 }).toEqual([{ status: 'failed', failure_code: 'conflict.digitize_source_not_clean', result: null }])
    expect(seenImages).toHaveLength(5)
    await expect(client.digitizeJob(scanned)).rejects.toMatchObject({ code: 'conflict.digitize_source_not_clean' })
    quarantineImage = undefined
    pdfEnabled = true

    revoke = true
    const { id: revoked } = await client.startDigitizeJob(input, 'revoked-digitization')
    const revokedStream = await client.digitizeJobEvents(revoked)
    await dispatch(revoked)
    await expect.poll(() => pool.query('SELECT status, failure_code, result FROM core.ai_digitize_jobs WHERE tenant_id = $1 AND id = $2', [tenantId, revoked]),
      { timeout: 6_000 }).toEqual([{ status: 'failed', failure_code: 'auth.forbidden', result: null }])
    expect(await revokedStream.text()).toContain('event: error\ndata: {"code":"auth.forbidden"}')
    await expect(client.digitizeJob(revoked)).rejects.toMatchObject({ status: 403 })
    expect(modelCalls).toEqual([
      'digitize', 'digitize', 'builder.generate', 'digitize', 'digitize', 'builder.generate',
      'digitize', 'builder.generate', 'digitize', 'digitize',
    ])
    if (assignment) {
      expect(await source.query('SELECT id FROM core.ai_digitize_jobs WHERE tenant_id = $1', [tenantId])).toEqual([])
      expect(await source.query('SELECT id FROM core.forms WHERE tenant_id = $1', [tenantId])).toEqual([{ id: formId }])
      await grant(['ai:use', 'forms:create'])
      revoke = false
      moveDuringModel = true
      const { id: moved } = await client.startDigitizeJob(input, 'moved-digitization')
      await dispatch(moved)
      try {
        await expect.poll(() => pool.query(`SELECT state FROM pgboss.job WHERE data->>'id' = $1 AND name = 'core.ai.digitize'`, [moved]),
          { timeout: 8_000 }).toEqual([{ state: 'completed' }])
        expect(await pool.query('SELECT result FROM core.ai_digitize_jobs WHERE tenant_id = $1 AND id = $2', [tenantId, moved]))
          .toEqual([{ result: null }])
      } finally { await place('dedicated:' + reference) }
    }
  } finally {
    tryNextPage.abort()
    await stop?.()
    await queue.close()
    await realKernel.stop()
    await rm(directory, { force: true, recursive: true })
  }
}
