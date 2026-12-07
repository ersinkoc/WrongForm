import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { classificationCases, classificationLabels } from '@wrongform/ai-evals/classification-cases'
import type { FormSchema, Node } from '@wrongform/builder-core'
import { emptySchema, runCoreMigrations, WfError } from '@wrongform/kernel'
import type { AiChunk } from '@wrongform/kernel'
import { analyzeSubmissionText } from '@wrongform/server'
import { v } from '@oxog/vld'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withLocalAiEval } from './local-ai-eval-fixture.js'
import { referenceEvalCheckpoint } from './reference-eval-checkpoint.js'
import { withTestDatabase } from './test-database.js'

const enabled = process.env.WRONGFORM_AI_EVAL_CLASSIFICATION === '1' && process.env.WRONGFORM_DATABASE_TESTS === '1'
const model = process.env.WRONGFORM_AI_EVAL_REFERENCE_MODEL
const resume = process.env.WRONGFORM_AI_EVAL_RESUME === '1'
const scoredCase = v.strictObject({ matched: v.boolean(),
  elapsedMs: v.number().int().nonnegative(), promptVersion: v.number().int().positive() })
const inputs = [
  new URL(import.meta.url),
  new URL('../../../tooling/ai-evals/datasets/classification/cases.ts', import.meta.url),
  new URL('../../../apps/server/src/services/ai/submission/text.ts', import.meta.url),
  new URL('../../../apps/server/src/services/ai/prompts/submission.classify/1.md', import.meta.url),
]
const plugin = 'classification-fixtures'
const fields: Node[] = [
  { id: 'nd_F1', kind: 'field', type: `${plugin}/text`, typeVersion: 1, props: {}, layout: { span: 12 }, key: 'message' },
  { id: 'nd_F2', kind: 'field', type: `${plugin}/text`, typeVersion: 1, props: {}, layout: { span: 12 }, key: 'contact', sensitive: true },
]

function form(locale: 'en' | 'tr'): FormSchema {
  const schema = emptySchema(locale)
  return { ...schema, pages: [{ id: 'pg_F', children: fields.map(node => node.id) }],
    nodes: Object.fromEntries(fields.map(node => [node.id, node])), settings: { ...schema.settings, ai: {
      classify: { labels: [...classificationLabels], sources: ['message', 'contact'], autoRun: false, applyAsTag: false },
    } },
  }
}

async function* recordedClassification(key: string): AsyncIterable<AiChunk> {
  yield { type: 'text', delta: JSON.stringify({ key, confidence: 0.9 }) }
  yield { type: 'done' }
}

test.runIf(enabled)('scores 200 bilingual classification outcomes through response analysis', async () => {
  const report = resolve(process.env.WRONGFORM_AI_EVAL_REPORT ?? 'test-results/ai-evals/submission.classify.json')
  const outcomes: { id: string; locale: 'en' | 'tr'; category: string; matched: boolean; elapsedMs?: number; error?: string }[] = []
  let digest: string | undefined
  const promptVersions = new Set<number>()
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const { database, tenantId } = await seedRealtimeForm(pool, Buffer.alloc(32, 218))
    await withLocalAiEval({ pool, database, tenantId, model, withPiiGuard: true }, async ({ kernel, gateway, digest: referenceDigest }) => {
      digest = referenceDigest
      const checkpoint = model && digest ? await referenceEvalCheckpoint({ output: report + '.progress', label: 'classification',
        model: { model, digest }, resume, cases: classificationCases, inputs }, raw => scoredCase.parse(raw)) : undefined
      const field = { name: 'text', kind: 'field', version: 1, propsSchema: v.strictObject({}), exprType: 'string' }
      kernel.registries.fields.registerForReload(plugin, field)
      for (const { id, locale, text, expected } of classificationCases) {
        const cached = resume ? await checkpoint?.read(id) : undefined
        if (cached) {
          const { promptVersion, matched, elapsedMs } = cached
          promptVersions.add(promptVersion)
          outcomes.push({ id, locale, category: expected, matched, elapsedMs })
          process.stdout.write(`Classification ${outcomes.length}/${classificationCases.length} ${id} resumed\n`)
          continue
        }
        const scope = { tenantId, requestId: 'classification-eval-' + id, actor: { kind: 'system' as const }, now: new Date(), locale,
          permissions: { tenant: new Set(['ai:use']), workspaces: new Map() } }
        const started = performance.now()
        let promptVersion: number | undefined
        let matched = false
        let error: string | undefined
        try {
          const result = await kernel.requests.run(scope, () => analyzeSubmissionText({ chat(ctx, input) {
            expect(ctx.prompt?.id).toBe('submission.classify')
            if (ctx.prompt) {
              promptVersion = ctx.prompt.version
              promptVersions.add(promptVersion)
            }
            expect(ctx.requireResponsePrivacy).toBe(true)
            expect(input.responseData?.sensitive).toEqual([['contact']])
            return gateway ? gateway.chat(ctx, input) : recordedClassification(expected)
          } }, kernel.registries, scope, { kind: 'classification', locale, schema: form(locale), enabled: new Set([plugin]),
            values: { message: text, contact: 'synthetic.' + id + '@example.test' }, signal: AbortSignal.timeout(130_000) }))
          matched = result.kind === 'classification' && result.data.key === expected
        } catch (failure) {
          if (!model) throw failure
          error = failure instanceof WfError ? failure.code : 'internal.unexpected'
        }
        const elapsedMs = Math.round(performance.now() - started)
        if (checkpoint && promptVersion && !error) {
          await checkpoint.write(id, { matched, elapsedMs, promptVersion })
        }
        outcomes.push({ id, locale, category: expected, matched, ...(model && { elapsedMs }), ...(error && { error }) })
        if (model) process.stdout.write(`Classification ${outcomes.length}/200 ${id} ${matched ? 'matched' : error ?? 'unexpected category'}\n`)
      }
    })
  })
  expect(outcomes).toHaveLength(200)
  expect(promptVersions.size).toBe(1)
  const [promptVersion] = promptVersions
  const matched = outcomes.filter(item => item.matched).length
  await mkdir(dirname(report), { recursive: true })
  await writeFile(report, JSON.stringify({ feature: 'submission.classify', mode: model ? 'reference' : 'recorded',
    promptVersion, model: model ? 'ollama:' + model : 'recorded', ...(digest && { digest }), total: outcomes.length, matched, cases: outcomes }, null, 2) + '\n')
  if (!model) expect(matched).toBe(outcomes.length)
}, model ? 28_800_000 : 180_000)
