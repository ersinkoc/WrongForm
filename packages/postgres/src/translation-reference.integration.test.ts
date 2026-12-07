import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { v } from '@oxog/vld'
import { translationFixtures, translationLocales } from '@wrongform/ai-evals/translation-cases'
import { translationTextIssues } from '@wrongform/builder-core/ai'
import type { TranslationSource } from '@wrongform/builder-core/ai'
import { runCoreMigrations, WfError } from '@wrongform/kernel'
import { maxTranslationModelRows, translateBuilderTexts } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withLocalAiEval } from './local-ai-eval-fixture.js'
import { referenceEvalCheckpoint } from './reference-eval-checkpoint.js'
import { withTestDatabase } from './test-database.js'

const enabled = process.env.WRONGFORM_AI_EVAL_REFERENCE_TRANSLATION === '1' && process.env.WRONGFORM_DATABASE_TESTS === '1'
const model = process.env.WRONGFORM_AI_EVAL_REFERENCE_MODEL
const sources: readonly TranslationSource[] = translationFixtures.map(({ id, source }) => ({ id, path: ['fixture', id], source, translations: {} }))
const batchSize = maxTranslationModelRows
const resume = process.env.WRONGFORM_AI_EVAL_RESUME === '1'
const scoreShape = { interpolationPreserved: v.boolean(), linksPreserved: v.boolean(), lengthWarning: v.boolean() }
const batchScore = v.strictObject({ modelCalls: v.number().int().positive(), rows: v.array(v.strictObject(scoreShape)).min(1).max(batchSize) })
const inputs = [
  new URL(import.meta.url),
  new URL('../../../apps/server/src/services/ai/translate.ts', import.meta.url),
  new URL('../../../apps/server/src/services/ai/prompts/builder.translate/1.md', import.meta.url),
]

interface TranslationReading {
  readonly id: string
  readonly locale: typeof translationLocales[number]
  readonly received: boolean
  readonly interpolationPreserved: boolean
  readonly linksPreserved: boolean
  readonly lengthWarning: boolean
  readonly error?: string
}

test.runIf(enabled)('scores real translations of 300 texts in three target languages', async () => {
  if (!model) throw new Error('Select an installed local translation reference model')
  const report = resolve(process.env.WRONGFORM_AI_EVAL_REPORT ?? 'test-results/ai-evals/builder.translate.reference.json')
  const rows: TranslationReading[] = []
  let modelCalls = 0
  let modelDigest: string | undefined
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const { database, tenantId } = await seedRealtimeForm(pool, Buffer.alloc(32, 136))
    await withLocalAiEval({ pool, database, tenantId, model }, async ({ kernel, gateway, digest }) => {
      if (!gateway || !digest) throw new Error('The translation reference model could not start')
      modelDigest = digest
      const checkpoint = await referenceEvalCheckpoint({ output: report + '.progress', label: 'translation', model: { model, digest },
        resume, cases: [translationLocales, batchSize, sources], inputs }, raw => batchScore.parse(raw))
      for (const locale of translationLocales) {
        for (let start = 0; start < sources.length; start += batchSize) {
          const entries = sources.slice(start, start + batchSize)
          const batchId = `${locale}-${start}`
          const cached = resume ? await checkpoint.read(batchId) : undefined
          if (cached) {
            if (cached.rows.length !== entries.length) throw new Error('The saved translation batch has a different number of rows')
            for (const [index, score] of cached.rows.entries()) {
              const entry = entries[index]
              if (entry === undefined) throw new Error('The saved translation batch has additional rows')
              rows.push({ id: entry.id, locale, received: true, ...score })
            }
            modelCalls += cached.modelCalls
            process.stdout.write(`Translation ${locale} ${start + entries.length}/${sources.length} resumed\n`)
            continue
          }
          const scope = { tenantId, requestId: `translation-eval-${locale}-${start}`, actor: { kind: 'system' as const }, now: new Date(), locale,
            permissions: { tenant: new Set(['ai:use']), workspaces: new Map() } }
          let returned = new Map<string, string>()
          let error: string | undefined
          let batchCalls = 0
          try {
            const translations = await kernel.requests.run(scope, () => translateBuilderTexts({ chat(requestScope, input) {
              batchCalls++
              return gateway.chat(requestScope, input)
            } }, scope, { entries, sourceLocale: 'en', targetLocale: locale, signal: AbortSignal.timeout(600_000) }))
            returned = new Map(translations.map(({ id, text }) => [id, text]))
          } catch (failure) {
            error = failure instanceof WfError ? failure.code : 'internal.unexpected'
          }
          modelCalls += batchCalls
          const scores = []
          for (const { id, source } of entries) {
            const text = returned.get(id)
            const issues = text === undefined ? [] : translationTextIssues(source, text)
            const ratio = text === undefined ? 1 : [...text].length / [...source].length
            const score = { interpolationPreserved: text !== undefined && !issues.includes('translation.interpolations_changed'),
              linksPreserved: text !== undefined && !issues.includes('translation.link_targets_changed'), lengthWarning: ratio < 0.5 || ratio > 1.5 }
            scores.push(score)
            rows.push({ id, locale, received: text !== undefined, ...score, ...(error && { error }) })
          }
          if (!error && returned.size === entries.length) await checkpoint.write(batchId, { modelCalls: batchCalls, rows: scores })
          process.stdout.write(`Translation ${locale} ${start + entries.length}/${sources.length} ${returned.size}/${entries.length}${error ? ' ' + error : ''}\n`)
        }
      }
    })
  })
  expect(rows).toHaveLength(900)
  await mkdir(dirname(report), { recursive: true })
  await writeFile(report, JSON.stringify({ feature: 'builder.translate', mode: 'reference', model: 'ollama:' + model, digest: modelDigest,
    sourceCount: sources.length, batchRows: batchSize, modelCalls, rows }, null, 2) + '\n')
}, 10_800_000)
