import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { v } from '@oxog/vld'
import { ruleCases, ruleFields } from '@wrongform/ai-evals/rule-cases'
import { scoreRuleExpression } from '@wrongform/ai-evals/rule-metrics'
import type { FormSchema, Node } from '@wrongform/builder-core'
import { standardFunctions } from '@wrongform/engine'
import { emptySchema, runCoreMigrations, WfError } from '@wrongform/kernel'
import type { AiChatRequest, AiChunk, WrongformKernel } from '@wrongform/kernel'
import { proposeBuilderRule } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withLocalAiEval } from './local-ai-eval-fixture.js'
import { withTestDatabase } from './test-database.js'

const enabled = process.env.WRONGFORM_AI_EVAL_RULE === '1' && process.env.WRONGFORM_DATABASE_TESTS === '1'
const model = process.env.WRONGFORM_AI_EVAL_REFERENCE_MODEL
const plugin = 'rule-fixtures'
const target = 'nd_target'
const functions = new Set(['isEmpty', 'isFilled'])
const fields: Node[] = ruleFields.map(({ key, en, tr, type }, index) => ({
  id: `nd_${index + 1}`, kind: 'field', type: `${plugin}/${type}`, typeVersion: 1, props: {}, layout: { span: 12 }, key, label: { en, tr },
}))
fields.push({ id: target, kind: 'field', type: `${plugin}/string`, typeVersion: 1, props: {}, layout: { span: 12 },
  key: 'detail', label: { en: 'Details', tr: 'Ayrıntı' } })

function installRuleCatalogue(registries: WrongformKernel['registries']) {
  for (const type of ['string', 'number', 'boolean']) {
    const field = { name: type, kind: 'field', version: 1, propsSchema: v.strictObject({}), exprType: type }
    registries.fields.registerForReload(plugin, field)
  }
  for (const { name, signature, impl } of standardFunctions) {
    const definition = { name, kind: 'function', callName: name, signature, impl }
    if (functions.has(name)) registries.functions.registerForReload(plugin, definition)
  }
}

function form(locale: 'en' | 'tr'): FormSchema {
  const schema = emptySchema(locale)
  return { ...schema, pages: [{ id: 'pg_rule', children: fields.map(node => node.id) }],
    nodes: Object.fromEntries(fields.map(node => [node.id, node])) }
}

async function* recordedRule(expression: string): AsyncIterable<AiChunk> {
  yield { type: 'text', delta: JSON.stringify({ expression, explanation: 'A recorded proposal for the behavior test' }) }
  yield { type: 'done' }
}

test.runIf(enabled)('scores 80 bilingual proposals from the production builder rule loop', async () => {
  const report = resolve(process.env.WRONGFORM_AI_EVAL_REPORT ?? 'test-results/ai-evals/builder.rule.json')
  const outcomes: { id: string; locale: 'en' | 'tr'; matched: boolean; attempts: number; elapsedMs?: number; error?: string }[] = []
  let digest: string | undefined
  const promptVersions = new Set<number>()
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const { database, tenantId } = await seedRealtimeForm(pool, Buffer.alloc(32, 135))
    await withLocalAiEval({ pool, database, tenantId, model }, async ({ kernel, gateway, digest: referenceDigest }) => {
      digest = referenceDigest
      installRuleCatalogue(kernel.registries)
      for (const item of ruleCases) {
        const { id, locale, setting, instruction, expression } = item
        const scope = { tenantId, requestId: 'rule-eval-' + id, actor: { kind: 'system' as const }, now: new Date(), locale,
          permissions: { tenant: new Set(['ai:use']), workspaces: new Map() } }
        let attempts = 0
        let feedback: unknown
        let matched = false
        let error: string | undefined
        const started = performance.now()
        try {
          const result = await kernel.requests.run(scope, () => proposeBuilderRule({ chat(ctx, input: AiChatRequest) {
            if (attempts) feedback = input.messages.at(-1)?.content
            attempts++
            expect(ctx.prompt?.id).toBe('builder.rule')
            if (ctx.prompt) promptVersions.add(ctx.prompt.version)
            expect(input.feature).toBe('builder.rule')
            expect(input.responseFormat?.type).toBe('json_schema')
            return gateway ? gateway.chat(ctx, input) : recordedRule(expression)
          } }, kernel.registries, scope, { locale, draft: { schema: form(locale), title: 'Eligibility and order details' },
            enabled: new Set([plugin]), request: { nodeId: target, rev: 0, setting, instruction }, signal: AbortSignal.timeout(400_000) }))
          matched = scoreRuleExpression(result.expression, item)
        } catch (failure) {
          if (!model) throw new Error(`Recorded rule ${id}: ${String(feedback ?? 'no model feedback')}`, { cause: failure })
          error = failure instanceof WfError ? failure.code : 'internal.unexpected'
        }
        outcomes.push({ id, locale, attempts, matched, ...(model && { elapsedMs: Math.round(performance.now() - started) }), ...(error && { error }) })
        if (model) process.stdout.write(`Rule ${outcomes.length}/80 ${id} ${matched ? 'matched' : error ?? 'unexpected behavior'}\n`)
      }
    })
  })
  const [promptVersion] = promptVersions
  expect(promptVersions.size).toBe(1)
  expect(promptVersion).toBeGreaterThan(0)
  const matched = outcomes.filter(item => item.matched).length
  await mkdir(dirname(report), { recursive: true })
  await writeFile(report, JSON.stringify({ feature: 'builder.rule', mode: model ? 'reference' : 'recorded',
    promptVersion, model: model ? 'ollama:' + model : 'recorded', ...(digest && { digest }), total: outcomes.length, matched, cases: outcomes }, null, 2) + '\n')
  expect(outcomes).toHaveLength(80)
  if (!model) expect(outcomes.filter(item => !item.matched).map(item => item.id)).toEqual([])
}, model ? 14_400_000 : 180_000)
