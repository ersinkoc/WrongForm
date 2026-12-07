import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { v } from '@oxog/vld'
import { chromium } from '@playwright/test'
import { extractionCases } from '@wrongform/ai-evals/extraction-cases'
import type { ExtractionCase } from '@wrongform/ai-evals/extraction-cases'
import { renderExtractionCase } from '@wrongform/ai-evals/extraction-source'
import type { FormSchema, Node } from '@wrongform/builder-core'
import { emptySchema, runCoreMigrations, WfError } from '@wrongform/kernel'
import type { AiChunk, WrongformKernel } from '@wrongform/kernel'
import { extractSubmissionDocument } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withLocalAiEval } from './local-ai-eval-fixture.js'
import { referenceEvalCheckpoint } from './reference-eval-checkpoint.js'
import { withTestDatabase } from './test-database.js'

const enabled = process.env.WRONGFORM_AI_EVAL_EXTRACTION === '1' && process.env.WRONGFORM_DATABASE_TESTS === '1'
const model = process.env.WRONGFORM_AI_EVAL_REFERENCE_MODEL
const resume = process.env.WRONGFORM_AI_EVAL_RESUME === '1'
const scoredCase = v.strictObject({ correct: v.number().int().nonnegative(),
  elapsedMs: v.number().int().nonnegative(), promptVersion: v.number().int().positive() })
const inputs = [
  new URL(import.meta.url),
  new URL('../../../tooling/ai-evals/datasets/extraction/source.ts', import.meta.url),
  new URL('../../../apps/server/src/services/ai/submission/extract.ts', import.meta.url),
  new URL('../../../apps/server/src/services/ai/prompts/submission.extract/1.md', import.meta.url),
]
const plugin = 'extraction-fixtures'
const sourceKey = 'attachment'
const plan = 'document'

function installCatalogue(registries: WrongformKernel['registries']) {
  const common = { kind: 'field', version: 1, propsSchema: v.strictObject({}) }
  const fields = [
    { ...common, name: 'file', exprType: 'file' },
    { ...common, name: 'string', exprType: 'string', valueSchema: () => v.string().min(1) },
    { ...common, name: 'number', exprType: 'number', valueSchema: () => v.number() },
    { ...common, name: 'boolean', exprType: 'boolean', valueSchema: () => v.boolean() },
  ]
  for (const field of fields) registries.fields.registerForReload(plugin, field)
}

function form(item: ExtractionCase): FormSchema {
  const schema = emptySchema(item.locale)
  const nodes: Node[] = item.fields.map(({ key, label, value }, i) => ({
    id: `nd_${i + 1}`, kind: 'field', type: `${plugin}/${typeof value}`, typeVersion: 1, props: {}, layout: { span: 12 }, key,
    label: { [item.locale]: label },
  }))
  nodes.push({ id: 'nd_F', kind: 'field', type: `${plugin}/file`, typeVersion: 1, props: {}, layout: { span: 12 }, key: sourceKey })
  return { ...schema, pages: [{ id: 'pg_F', children: nodes.map(node => node.id) }],
    nodes: Object.fromEntries(nodes.map(node => [node.id, node])), settings: { ...schema.settings, ai: {
      extract: [{ name: plan, sourceFileKey: sourceKey, targets: item.fields.map(({ key }) => ({ key })), autoApply: false, autoRun: false }],
    } },
  }
}

async function* recordedFields(item: ExtractionCase): AsyncIterable<AiChunk> {
  yield { type: 'text', delta: JSON.stringify({ fields: item.fields.map(({ key, value }) => ({ key, value })) }) }
  yield { type: 'done' }
}

test.runIf(enabled)('scores forty filled document images through the response extraction loop', async () => {
  const report = resolve(process.env.WRONGFORM_AI_EVAL_REPORT ?? 'test-results/ai-evals/submission.extract.json')
  const directory = resolve(process.env.WRONGFORM_AI_EVAL_EXTRACTION_ARTIFACTS ?? 'test-results/ai-evals/submission-extraction-sources')
  const outcomes: { id: string; locale: 'en' | 'tr'; source: 'pdf' | 'scan'; correct: number; expected: number; elapsedMs?: number; error?: string }[] = []
  let digest: string | undefined
  const promptVersions = new Set<number>()
  await mkdir(directory, { recursive: true })
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({ viewport: { width: 794, height: 1123 } })
    await page.route('**/*', route => route.abort())
    await withTestDatabase(async ({ pool }) => {
      await runCoreMigrations(pool)
      const { database, tenantId } = await seedRealtimeForm(pool, Buffer.alloc(32, 220))
      await withLocalAiEval({ pool, database, tenantId, model, withPiiGuard: true }, async ({ kernel, gateway, digest: referenceDigest }) => {
        digest = referenceDigest
        const checkpoint = model && digest ? await referenceEvalCheckpoint({ output: report + '.progress', label: 'extraction',
          model: { model, digest }, resume, cases: extractionCases, inputs }, raw => scoredCase.parse(raw)) : undefined
        installCatalogue(kernel.registries)
        for (const item of extractionCases) {
          const { id, locale, source } = item
          const cached = resume ? await checkpoint?.read(id) : undefined
          if (cached) {
            const { correct, elapsedMs, promptVersion } = cached
            if (correct > item.fields.length) throw new Error('The saved extraction score exceeds the number of fields')
            promptVersions.add(promptVersion)
            outcomes.push({ id, locale, source, correct, expected: item.fields.length, elapsedMs })
            process.stdout.write(`Extraction ${outcomes.length}/${extractionCases.length} ${id} resumed\n`)
            continue
          }
          const bytes = await renderExtractionCase(page, directory, item)
          const scope = { tenantId, requestId: 'extraction-eval-' + id, actor: { kind: 'system' as const }, now: new Date(), locale,
            permissions: { tenant: new Set(['ai:use']), workspaces: new Map() } }
          const started = performance.now()
          let promptVersion: number | undefined
          let correct = 0
          let error: string | undefined
          try {
            const result = await kernel.requests.run(scope, () => extractSubmissionDocument({ chat(ctx, input) {
              expect(ctx.prompt?.id).toBe('submission.extract')
              if (ctx.prompt) {
                promptVersion = ctx.prompt.version
                promptVersions.add(promptVersion)
              }
              expect(ctx.requireResponsePrivacy).toBe(true)
              return gateway ? gateway.chat(ctx, input) : recordedFields(item)
            } }, kernel.registries, scope, { name: plan, sourceFileKey: sourceKey, locale, schema: form(item), enabled: new Set([plugin]),
              pages: [{ type: 'image', mime: 'image/png', data: bytes }], signal: AbortSignal.timeout(255_000) }))
            correct = item.fields.filter(({ key, value }) => result.data.values[key] === value).length
          } catch (failure) {
            if (!model) throw failure
            error = failure instanceof WfError ? failure.code : 'internal.unexpected'
          }
          const elapsedMs = Math.round(performance.now() - started)
          if (checkpoint && promptVersion && !error) await checkpoint.write(id, { correct, elapsedMs, promptVersion })
          outcomes.push({ id, locale, source, correct, expected: item.fields.length,
            ...(model && { elapsedMs }), ...(error && { error }) })
          if (model) process.stdout.write(`Extraction ${outcomes.length}/40 ${id} ${correct}/${item.fields.length}${error ? ' ' + error : ''}\n`)
        }
      })
    })
  } finally { await browser.close() }
  expect(outcomes).toHaveLength(40)
  expect(promptVersions.size).toBe(1)
  const [promptVersion] = promptVersions
  const correct = outcomes.reduce((sum, item) => sum + item.correct, 0)
  const expected = outcomes.reduce((sum, item) => sum + item.expected, 0)
  await mkdir(dirname(report), { recursive: true })
  await writeFile(report, JSON.stringify({ feature: 'submission.extract', mode: model ? 'reference' : 'recorded',
    promptVersion, model: model ? 'ollama:' + model : 'recorded', ...(digest && { digest }), correct, expected, cases: outcomes }, null, 2) + '\n')
  if (!model) expect(correct).toBe(expected)
}, model ? 14_400_000 : 180_000)
