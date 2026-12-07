import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import type { DigitizeCase } from '@wrongform/ai-evals/digitize-cases'
import { digitizeCases } from '@wrongform/ai-evals/digitize-cases'
import { renderDigitizeCase } from '@wrongform/ai-evals/digitize-source'
import { digitizeAccuracy, scoreDigitizeFields } from '@wrongform/ai-evals/digitize-metrics'
import { chromium } from '@playwright/test'
import { runCoreMigrations, WfError } from '@wrongform/kernel'
import type { AiChatRequest, AiChunk } from '@wrongform/kernel'
import { extractDigitizePages } from '@wrongform/server'
import { expect, test } from 'vitest'
import { digitizeCheckpoint } from './digitize-eval-checkpoint.js'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withLocalAiEval } from './local-ai-eval-fixture.js'
import { withTestDatabase } from './test-database.js'

const enabled = process.env.WRONGFORM_AI_EVAL_DIGITIZE === '1' && process.env.WRONGFORM_DATABASE_TESTS === '1'
const model = process.env.WRONGFORM_AI_EVAL_REFERENCE_MODEL
type Counts = ReturnType<typeof scoreDigitizeFields>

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
  let digest: string | undefined
  const output = resolve(process.env.WRONGFORM_AI_EVAL_DIGITIZE_ARTIFACTS ?? 'test-results/ai-evals/digitize-sources')
  const report = resolve(process.env.WRONGFORM_AI_EVAL_REPORT ?? output + '.json')
  const outcomes: (Counts & { readonly id: string; readonly source: 'pdf' | 'scan'; readonly elapsedMs?: number; readonly error?: string })[] = []
  const browser = await chromium.launch()
  await mkdir(output, { recursive: true })
  try {
    const page = await browser.newPage({ viewport: { width: 794, height: 1123 } })
    await page.route('**/*', route => route.abort())
    await withTestDatabase(async ({ pool }) => {
      await runCoreMigrations(pool)
      const { database, tenantId } = await seedRealtimeForm(pool, Buffer.alloc(32, 132))
      await withLocalAiEval({ pool, database, tenantId, model }, async ({ kernel, gateway, digest: referenceDigest }) => {
        digest = referenceDigest
        const resume = process.env.WRONGFORM_AI_EVAL_DIGITIZE_RESUME === '1'
        const checkpoint = model && digest ? await digitizeCheckpoint(output, { model, digest }, resume) : undefined
        for (const item of digitizeCases) {
          const cached = resume ? await checkpoint?.read(item.id) : undefined
          if (cached) {
            const detected = cached.pages.flatMap(({ sections }) => sections.flatMap(({ items }) => items))
            outcomes.push({ id: item.id, source: item.source, ...scoreDigitizeFields(item.fields, detected, item.language), elapsedMs: cached.elapsedMs })
            process.stdout.write(`Digitization ${outcomes.length}/25 ${item.id} resumed\n`)
            continue
          }
          const image = await renderDigitizeCase(page, output, item)
          const scope = { tenantId, requestId: 'digitize-eval-' + item.id, actor: { kind: 'system' as const }, now: new Date(), locale: item.language,
            permissions: { tenant: new Set(['ai:use']), workspaces: new Map() } }
          const started = performance.now()
          let detected: Parameters<typeof scoreDigitizeFields>[1] = []
          let error: string | undefined
          try {
            const pages = await kernel.requests.run(scope, () => extractDigitizePages(gateway ?? recordedGateway(item), scope,
              [{ type: 'image', mime: 'image/png', data: image }], { signal: AbortSignal.timeout(540_000) }))
            detected = pages.flatMap(({ sections }) => sections.flatMap(({ items }) => items))
            if (checkpoint) {
              await checkpoint.write(item.id, { pages, elapsedMs: Math.round(performance.now() - started) })
              await writeFile(join(output, item.id + '.json'), JSON.stringify(pages, null, 2) + '\n')
            }
          } catch (failure) {
            if (!model) throw failure
            error = failure instanceof WfError ? failure.code : 'internal.unexpected'
          }
          const outcome = { id: item.id, source: item.source, ...scoreDigitizeFields(item.fields, detected, item.language),
            ...(model && { elapsedMs: Math.round(performance.now() - started) }), ...(error && { error }) }
          outcomes.push(outcome)
          if (model) process.stdout.write(`Digitization ${outcomes.length}/25 ${item.id} ${outcome.matched}/${outcome.expected}${error ? ' ' + error : ''}\n`)
        }
      })
    })
  } finally { await browser.close() }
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
