import { runCoreMigrations } from '@wrongform/kernel'
import { createAiGenerationDraft, createBuilderAiLoop } from '@wrongform/server'
import { seedRealtimeForm } from '../draft-realtime-test-fixture.js'
import { withLocalAiEval } from '../local-ai-eval-fixture.js'
import { withTestDatabase } from '../test-database.js'
import { compareEdit, editCases } from './edits.js'
import type { BuilderEvalCase, CaseResult } from './report.js'
import { evaluateCase, evaluateProposal } from './report.js'
import { createScriptedRegistry } from './scripted.js'

const minimumValid = 0.95
const minimumMatched = 0.85
const catalog = new Set(['core-fields'])

export async function evaluateLocalBuilder(cases: readonly BuilderEvalCase[], model: string) {
  if (process.env.WRONGFORM_DATABASE_TESTS !== '1') throw new Error('Run the local reference evaluation against the test PostgreSQL service')
  const results: (CaseResult & { feature: 'builder.generate' | 'builder.edit' })[] = []
  let digest: string | undefined
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const { database, tenantId } = await seedRealtimeForm(pool, Buffer.alloc(32, 139))
    await withLocalAiEval({ pool, database, tenantId, model }, async ({ gateway, kernel, digest: stableDigest }) => {
      if (!gateway || !stableDigest) throw new Error('The local builder provider is unavailable')
      digest = stableDigest
      const loop = createBuilderAiLoop({ gateway, registries: createScriptedRegistry() })
      async function runCase(id: string, locale: string, input: Parameters<typeof loop>[1], check: (events: ReturnType<typeof loop>) => Promise<CaseResult>) {
        const scope = { tenantId, requestId: 'builder-reference-' + id, actor: { kind: 'system' as const }, now: new Date(), locale,
          permissions: { tenant: new Set(['ai:use']), workspaces: new Map() } }
        const result = await kernel.requests.run(scope, () => check(loop(scope, { ...input, signal: AbortSignal.timeout(390_000) })))
        results.push({ ...result, feature: input.feature === 'builder.edit' ? 'builder.edit' : 'builder.generate' })
        process.stdout.write(`Builder ${results.length}/60 ${result.id} ${result.result}\n`)
      }
      for (const item of cases) {
        const schema = createAiGenerationDraft(item.locale, item.mode)
        await runCase(item.id, item.locale, { feature: 'builder.generate', instruction: item.prompt, locale: item.locale,
          enabled: catalog, draft: { schema, rev: 0 } }, events => evaluateCase(item, events))
      }
      for (const item of editCases) {
        await runCase(item.id, item.locale, { feature: 'builder.edit', instruction: item.prompt, locale: item.locale,
          enabled: catalog, draft: { schema: item.schema, rev: 5 } }, events => evaluateProposal(item.id, events, preview => compareEdit(preview, item)))
      }
    })
  })
  if (!digest || results.length !== 60) throw new Error('The local builder reference run did not finish')
  const withinBudget = results.filter(item => item.attempts >= 1 && item.attempts <= 3)
  const valid = withinBudget.filter(item => item.result === 'matched' || item.result === 'expectation_missed').length
  const matched = withinBudget.filter(item => item.result === 'matched').length
  return { status: 'measured' as const, mode: 'local' as const, model: 'ollama:' + model, digest,
    total: results.length, valid, matched, thresholdsMet: valid / results.length >= minimumValid && matched / results.length >= minimumMatched,
    cases: results }
}
