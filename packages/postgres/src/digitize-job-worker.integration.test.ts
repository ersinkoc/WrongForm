import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { v } from '@oxog/vld'
import { createWrongformKernel, eventEnvelopeSchema, EventProcessor, newId, readTenantPermissions, runCoreMigrations } from '@wrongform/kernel'
import type { AiChatRequest, AiChunk } from '@wrongform/kernel'
import {
  createDigitizeJobWorker, createLocalStorage, enqueueDigitizeJob, readDigitizeJob, registerDigitizeRequests, startDigitizeWorker,
} from '@wrongform/server'
import { expect, test, vi } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { PostgresJobQueue } from './pg-boss.js'
import { withTestDatabase } from './test-database.js'

const pdf = Buffer.from('%PDF-1.7\nSynthetic blank form\n%%EOF\n')
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR42mNgAAAAAgABSM8CqAAAAABJRU5ErkJggg==', 'base64')
const box = { x: 0.1, y: 0.3, w: 0.4, h: 0.2 }

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('digitizes a private PDF through the queue and stops model calls when the initiator loses access', async () => {
  await withTestDatabase(async ({ pool, url }) => {
    await runCoreMigrations(pool)
    const { database, tenantId, roleId, formId } = await seedRealtimeForm(pool, Buffer.alloc(32, 109))
    const [existing] = await pool.query('SELECT workspace_id, created_by FROM core.forms WHERE tenant_id = $1 AND id = $2', [tenantId, formId])
    const { workspace_id: workspaceId, created_by: userId } = v.object({ workspace_id: v.string(), created_by: v.string() }).parse(existing)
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
    const kernel = { ...realKernel, isCurrentPlugin: (id: string, candidate: string | null) => id === 'pdf-chromium' && candidate === 'digitize-pdf',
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
    let revoke = false
    const gateway = {
      async *chat(_scope: { tenantId: string }, input: AiChatRequest): AsyncGenerator<AiChunk> {
        modelCalls.push(input.feature)
        if (input.feature === 'digitize') {
          const content = input.messages[1]?.content
          const instruction = typeof content !== 'string' ? content?.[0] : undefined
          const second = instruction?.type === 'text' && /^Extract page 2/u.test(instruction.text)
          if (second) {
            enteringSecondPage.abort()
            if (!tryNextPage.signal.aborted) await once(tryNextPage.signal, 'abort')
          }
          if (revoke) await grant(['forms:create'])
          yield { type: 'text', delta: JSON.stringify({ sections: [{ items: [
            { label: second ? 'Notes' : 'Contact', inferredType: 'text', bbox: box },
          ] }] }) }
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
      const origin = { tenantId, actor: { kind: 'user' as const, id: userId }, requestId: 'digitize-worker', now: new Date(), locale: 'en' }
      const permissions = await database.withTenant(tenantId, tx => readTenantPermissions(tx, userId, tenantId)) ?? expect.unreachable()
      const scope = { ...origin, permissions }
      const read = (id: string) => database.withTenant(tenantId, tx => readDigitizeJob(tx, scope, id))
      const queueAndDispatch = async () => {
        const { id } = await outbox.transaction(origin, tx => enqueueDigitizeJob(tx, scope, { workspaceId, fileId, mode: 'single', locale: 'en' }))
        const [row] = await pool.query(`
          SELECT payload FROM core.outbox WHERE tenant_id = $1 AND type = 'core.ai_digitize_requested' AND payload#>>'{subject,id}' = $2
        `, [tenantId, id])
        await processor.consume(subscriber.id, eventEnvelopeSchema.parse(row?.payload))
        return id
      }
      const id = await queueAndDispatch()
      await expect.poll(async () => {
        if (workerError) throw workerError
        return read(id)
      }, { timeout: 6_000 })
        .toMatchObject({ status: 'running', processedPages: 1, totalPages: 2, result: null })
      if (!enteringSecondPage.signal.aborted) await once(enteringSecondPage.signal, 'abort', { signal: AbortSignal.timeout(6_000) })
      tryNextPage.abort()
      await expect.poll(async () => (await read(id)).status, { timeout: 6_000 }).toBe('ready')
      const result = await read(id)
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

      revoke = true
      const revoked = await queueAndDispatch()
      await expect.poll(() => pool.query('SELECT status, failure_code, result FROM core.ai_digitize_jobs WHERE tenant_id = $1 AND id = $2', [tenantId, revoked]),
        { timeout: 6_000 }).toEqual([{ status: 'failed', failure_code: 'auth.forbidden', result: null }])
      expect(modelCalls).toEqual(['digitize', 'digitize', 'builder.generate', 'digitize'])
    } finally {
      tryNextPage.abort()
      await stop?.()
      await queue.close()
      await realKernel.stop()
      await rm(directory, { force: true, recursive: true })
    }
  })
}, 30_000)
