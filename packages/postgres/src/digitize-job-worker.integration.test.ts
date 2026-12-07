import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { v } from '@oxog/vld'
import { createIdentitySessions, createRateLimiter, createWrongformKernel, eventEnvelopeSchema, EventProcessor, newId, runCoreMigrations } from '@wrongform/kernel'
import type { AiChatRequest, AiChunk } from '@wrongform/kernel'
import {
  createDigitizeImageRoutes, createDigitizeJobRoutes, createDigitizeJobWorker, createDigitizeSourceRoutes, createFormRoutes, createHttpApp, createLocalStorage,
  createTenantAuthenticator, registerDigitizeRequests, startDigitizeWorker,
} from '@wrongform/server'
import { createWrongformClient } from '@wrongform/sdk'
import { expect, test, vi } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { PostgresJobQueue } from './pg-boss.js'
import { withTestDatabase } from './test-database.js'

const pdf = Buffer.from('%PDF-1.7\nSynthetic blank form\n%%EOF\n')
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR42mNgAAAAAgABSM8CqAAAAABJRU5ErkJggg==', 'base64')
const webp = Buffer.from('UklGRiQAAABXRUJQVlA4TBcAAAAvAkAAAA9wDLLr/D+Vfv5jCS84iOh/BAA=', 'base64')
const scannedPng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAIAAAASFvFNAAAAFUlEQVR4nGOUDJrMwMDAwMDAxAADABGeAQJHeJcBAAAAAElFTkSuQmCC', 'base64')
const docx = Buffer.from('UEsDBBQAAAAIANJMh13HHBc8CgAAAAgAAAATAAAAW0NvbnRlbnRfVHlwZXNdLnhtbLMJqSxILda3AwBQSwMEFAAAAAgA0kyHXY6tJTB3AAAAngAAABEAAAB3b3JkL2RvY3VtZW50LnhtbEXOMQ7CMAwF0KtUPQCuGBiikIWThMS0lWo7coxSbk9TBpb3ZVtfsm8uS3oTsg07bVxdu4+LWXEANS1IsV6kIB+3lyhFO0adoYnmopKw1pVn2uA6TTeguPIYfHNPyZ+epaMdCw9hi8kGjoQe+qarp+X014L/R+ELUEsDBBQAAAAIANJMh11zbXljFwAAABUAAAAQAAAAd29yZC9oZWFkZXIxLnhtbAsoyixLLElVyEhNTEktUshNLMpOLQIAUEsBAhQDFAAAAAgA0kyHXcccFzwKAAAACAAAABMAAAAAAAAAAAAAAIABAAAAAFtDb250ZW50X1R5cGVzXS54bWxQSwECFAMUAAAACADSTIddjq0lMHcAAACeAAAAEQAAAAAAAAAAAAAAgAE7AAAAd29yZC9kb2N1bWVudC54bWxQSwECFAMUAAAACADSTIddc215YxcAAAAVAAAAEAAAAAAAAAAAAAAAgAHhAAAAd29yZC9oZWFkZXIxLnhtbFBLBQYAAAAAAwADAL4AAAAmAQAAAAA=', 'base64')
const docxMime = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
const box = { x: 0.1, y: 0.3, w: 0.4, h: 0.2 }

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('digitizes private PDF and ordered image jobs and rechecks access before each model call', async () => {
  await withTestDatabase(async ({ pool, url }) => {
    await runCoreMigrations(pool)
    const masterKey = Buffer.alloc(32, 109)
    const { database, tenantId, roleId, formId, cookie, csrfToken } = await seedRealtimeForm(pool, masterKey)
    const [existing] = await pool.query('SELECT workspace_id FROM core.forms WHERE tenant_id = $1 AND id = $2', [tenantId, formId])
    const workspaceId = v.string().parse(existing?.workspace_id)
    const grant = (permissions: string[]) => pool.query('UPDATE core.roles SET permissions = $3 WHERE tenant_id = $1 AND id = $2',
      [tenantId, roleId, permissions])
    await grant(['ai:use', 'forms:create'])
    await pool.query(`
      INSERT INTO core.plugin_installations (plugin_id, version, trust, manifest, status, candidate_digest)
      VALUES ('pdf-chromium','0.1.0','core','{}','installed','digitize-pdf')
    `)
    await pool.query("INSERT INTO core.tenant_plugins (tenant_id,plugin_id,enabled) VALUES ($1,'pdf-chromium',true)", [tenantId])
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
    const gateway = {
      async *chat(_scope: { tenantId: string }, input: AiChatRequest): AsyncGenerator<AiChunk> {
        modelCalls.push(input.feature)
        if (input.feature === 'digitize') {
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
      const outbox = kernel.events.outbox ?? expect.unreachable()
      const processor = new EventProcessor(outbox, kernel.events.consumers)
      const subscriber = registerDigitizeRequests(kernel.events.consumers, queue)
      await queue.start()
      const worker = createDigitizeJobWorker({ database, kernel, storage, gateway })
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
      const app = createHttpApp({
        version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests, publicUrl: origin, authenticate },
        rateLimiter: createRateLimiter(database, { secret: masterKey }),
        routes: [...createFormRoutes(kernel), ...createDigitizeJobRoutes({ kernel, authenticate, storageAvailable: true }),
          ...createDigitizeSourceRoutes({ kernel, storage, scanFiles: false }), ...createDigitizeImageRoutes({ kernel, storage, scanFiles: false })],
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
      expect(await client.digitizePdfSource(workspaceId, fileId)).toMatchObject({ fileId, status: 'clean' })
      const { id } = await client.startDigitizeJob(input, 'first-digitization')
      expect(await client.startDigitizeJob(input, 'first-digitization')).toEqual({ id, status: 'queued' })
      await expect(client.startDigitizeJob({ ...input, mode: 'wizard' }, 'first-digitization'))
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
      expect(decoder.decode((await reader.read()).value)).toContain('"processedPages":1')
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
      await pool.query("INSERT INTO core.workspaces (id, tenant_id, name) VALUES ($1,$2,'Independent workspace')", [foreignWorkspace, tenantId])
      const create = { title: 'Prepared contact form', workspaceId, jobId: id }
      await expect(client.createFormFromDigitize({ ...create, workspaceId: foreignWorkspace }, 'wrong-workspace'))
        .rejects.toMatchObject({ status: 404 })
      const [created, repeated] = await Promise.all([
        client.createFormFromDigitize(create, 'apply-first'), client.createFormFromDigitize(create, 'apply-concurrent'),
      ])
      expect(created.id).toBe(repeated.id)
      expect(await pool.query('SELECT applied_form_id FROM core.ai_digitize_jobs WHERE tenant_id = $1 AND id = $2', [tenantId, id]))
        .toEqual([{ applied_form_id: created.id }])
      expect(await pool.query("SELECT source, kind FROM core.form_ops WHERE tenant_id = $1 AND form_id = $2", [tenantId, created.id]))
        .toEqual([{ source: 'ai', kind: 'node.insert' }])

      pdfEnabled = false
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

      const document = new File([docx], 'Contact form.docx', { type: docxMime })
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
    } finally {
      tryNextPage.abort()
      await stop?.()
      await queue.close()
      await realKernel.stop()
      await rm(directory, { force: true, recursive: true })
    }
  })
}, 30_000)
