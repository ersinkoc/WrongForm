import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { v } from '@oxog/vld'
import { chromium } from '@playwright/test'
import { createOllamaTransport, createWrongformKernel, runCoreMigrations, WfError } from '@wrongform/kernel'
import type { AiChatRequest, AiChunk } from '@wrongform/kernel'
import { createTenantAi, extractDigitizePages } from '@wrongform/server'
import { expect, test } from 'vitest'
import type { DigitizeCase } from '../../../tooling/ai-evals/datasets/digitize/cases.ts'
import { digitizeCases } from '../../../tooling/ai-evals/datasets/digitize/cases.js'
import { renderDigitizeCase } from '../../../tooling/ai-evals/datasets/digitize/source.js'
import { digitizeAccuracy, scoreDigitizeFields } from '../../../tooling/ai-evals/digitize-metrics.js'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const enabled = process.env.WRONGFORM_AI_EVAL_DIGITIZE === '1' && process.env.WRONGFORM_DATABASE_TESTS === '1'
const model = process.env.WRONGFORM_AI_EVAL_REFERENCE_MODEL
const ollama = { id: 'ai-ollama', package: '@wrongform/plugin-ai-ollama', version: '0.1.0', trust: 'core' } as const
const catalog = v.object({ models: v.array(v.object({ model: v.string(), digest: v.string().regex(/^[a-f0-9]{64}$/u) })) })
type Counts = ReturnType<typeof scoreDigitizeFields>

async function modelDigest(transport: ReturnType<typeof createOllamaTransport>, selected: string) {
  const response = await transport.listModels(AbortSignal.timeout(10_000))
  if (!response.ok) throw new Error('The local reference model catalog could not be read')
  const match = catalog.parse(await response.json()).models.find(entry => entry.model === selected)
  if (!match) throw new Error('Install the selected reference model in the local Ollama instance first')
  return match.digest
}

function recordedGateway(item: DigitizeCase) {
  return {
    async *chat(_scope: object, request: AiChatRequest): AsyncIterable<AiChunk> {
      expect(request.feature).toBe('digitize')
      expect(request.responseFormat?.type).toBe('json_schema')
      const fields = item.fields.map(([label, type, choices]) => ({
        label, type, box: null, ...(choices && (type === 'table' ? { tableColumns: choices } : { options: choices })),
      }))
      yield { type: 'text', delta: JSON.stringify({ title: item.title, fields }) }
      yield { type: 'done' }
    },
  }
}

test.runIf(enabled)('scores real synthetic PDF and scan inputs through the digitization page reader', async () => {
  if (model && process.env.WRONGFORM_OLLAMA_CLOUD_DISABLED !== 'true') throw new Error('The reference instance must have its cloud features disabled')
  const transport = model ? createOllamaTransport({ origin: 'http://127.0.0.1:11434', address: '127.0.0.1', cloudDisabled: true }) : undefined
  const digest = transport && model ? await modelDigest(transport, model) : undefined
  const output = resolve(process.env.WRONGFORM_AI_EVAL_DIGITIZE_ARTIFACTS ?? 'test-results/ai-evals/digitize-sources')
  const report = resolve(process.env.WRONGFORM_AI_EVAL_REPORT ?? output + '.json')
  const outcomes: (Counts & { readonly id: string; readonly source: 'pdf' | 'scan'; readonly elapsedMs?: number; readonly error?: string })[] = []
  const browser = await chromium.launch()
  const directory = await mkdtemp(join(tmpdir(), 'wrongform-digitize-eval-'))
  await mkdir(output, { recursive: true })
  try {
    const page = await browser.newPage({ viewport: { width: 794, height: 1123 } })
    await page.route('**/*', route => route.abort())
    await withTestDatabase(async ({ pool }) => {
      await runCoreMigrations(pool)
      const { database, tenantId } = await seedRealtimeForm(pool, Buffer.alloc(32, 132))
      await pool.query("UPDATE core.plans SET limits = '{\"aiTokensPerMonth\":2000000}' WHERE id = 'realtime-test'")
      if (model) await pool.query('UPDATE core.tenants SET settings = $2::jsonb WHERE id = $1', [tenantId, { ai: { provider: 'ai-ollama/chat', model } }])
      if (transport) {
        await mkdir(join(directory, 'node_modules', '@wrongform'), { recursive: true })
        await symlink(fileURLToPath(new URL('../../../plugins/ai-ollama/', import.meta.url)), join(directory, 'node_modules', ollama.package), 'junction')
        const { id, ...locked } = ollama
        await writeFile(join(directory, 'wrongform.plugins.lock.json'), JSON.stringify({ version: 1, plugins: { [id]: { ...locked, permissions: [] } } }))
      }
      const kernel = await createWrongformKernel({ directory, database, installationPool: pool, plugins: transport ? [ollama] : [],
        ...(transport && { corePackages: new Map([[ollama.id, ollama.package]]), ollamaTransport: transport }),
        hookLogger: { warn() {}, error() {} },
      })
      try {
        if (transport) {
          expect(kernel.plugins.status(ollama.id)).toEqual({ state: 'ready' })
          await pool.query('INSERT INTO core.tenant_plugins (tenant_id,plugin_id,enabled) VALUES ($1,$2,true)', [tenantId, ollama.id])
        }
        const liveGateway = transport ? createTenantAi({ database, kernel }) : undefined
        for (const item of digitizeCases) {
          const image = await renderDigitizeCase(page, output, item)
          const scope = { tenantId, requestId: 'digitize-eval-' + item.id, actor: { kind: 'system' as const }, now: new Date(), locale: item.language,
            permissions: { tenant: new Set(['ai:use']), workspaces: new Map() } }
          const started = performance.now()
          let detected: Parameters<typeof scoreDigitizeFields>[1] = []
          let error: string | undefined
          try {
            const pages = await kernel.requests.run(scope, () => extractDigitizePages(liveGateway ?? recordedGateway(item), scope,
              [{ type: 'image', mime: 'image/png', data: image }], { signal: AbortSignal.timeout(540_000) }))
            detected = pages.flatMap(({ sections }) => sections.flatMap(({ items }) => items))
            if (model) await writeFile(join(output, item.id + '.json'), JSON.stringify(pages, null, 2) + '\n')
          } catch (failure) {
            if (!model) throw failure
            error = failure instanceof WfError ? failure.code : 'internal.unexpected'
          }
          const outcome = { id: item.id, source: item.source, ...scoreDigitizeFields(item.fields, detected, item.language),
            ...(model && { elapsedMs: Math.round(performance.now() - started) }), ...(error && { error }) }
          outcomes.push(outcome)
          if (model) process.stdout.write(`Digitization ${outcomes.length}/25 ${item.id} ${outcome.matched}/${outcome.expected}${error ? ' ' + error : ''}\n`)
        }
      } finally { await kernel.stop() }
    })
  } finally { await browser.close(); await rm(directory, { force: true, recursive: true }) }
  if (transport && model && await modelDigest(transport, model) !== digest) throw new Error('The reference model changed during evaluation')
  const total = outcomes.reduce((sum, item) => ({ expected: sum.expected + item.expected, detected: sum.detected + item.detected,
    matched: sum.matched + item.matched, correctTypes: sum.correctTypes + item.correctTypes, boxedMatches: sum.boxedMatches + item.boxedMatches }),
  { expected: 0, detected: 0, matched: 0, correctTypes: 0, boxedMatches: 0 })
  await mkdir(dirname(report), { recursive: true })
  await writeFile(report, JSON.stringify({
    feature: 'digitize', mode: model ? 'reference' : 'recorded', model: model ? 'ollama:' + model : 'recorded',
    ...(digest && { digest }), ...total, ...digitizeAccuracy(total), cases: outcomes,
  }, null, 2) + '\n')
  expect(outcomes).toHaveLength(25)
  if (!model) expect(digitizeAccuracy(total)).toEqual({ fieldF1: 1, typeAccuracy: 1 })
}, model ? 7_200_000 : 180_000)
