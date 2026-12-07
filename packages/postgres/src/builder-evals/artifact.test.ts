import { mkdir, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { expect, test } from 'vitest'
import { evaluateLocalBuilder } from './local-reference.js'
import { evaluateRecordedEdits } from './edits.js'
import { evaluateReference } from './reference.js'
import { loadCases } from './report.js'
import { evaluateScripted } from './scripted.js'

test.runIf(process.env.WRONGFORM_AI_EVAL_ARTIFACT === '1')('writes the builder AI evaluation artifact', async () => {
  const cases = await loadCases()
  const scripted = await evaluateScripted(cases)
  const edits = await evaluateRecordedEdits()
  const recorded = process.env.WRONGFORM_AI_EVAL_RECORDED === '1'
  const model = process.env.WRONGFORM_AI_EVAL_REFERENCE_MODEL
  const file = process.env.WRONGFORM_AI_EVAL_REPORT || 'test-results/builder-ai-eval.json'
  const reference = recorded ? { status: 'not_configured' as const } : model ? await evaluateLocalBuilder(cases, model, file) : await evaluateReference(cases, process.env)
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, JSON.stringify({ schemaVersion: 1, scripted, edits, reference }, null, 2) + '\n')
  expect(scripted.total).toBe(30)
  expect(edits).toMatchObject({ total: 30, first: 25, withinThree: 30 })
  if (recorded) {
    expect(scripted).toMatchObject({ first: 23, withinThree: 28 })
    expect(scripted.cases.filter(item => item.result !== 'matched').map(({ id, result }) => [id, result])).toEqual([
      ['25-delivery', 'rejected'], ['30-material-return', 'expectation_missed'],
    ])
  }
  const warning = recorded ? undefined : reference.status === 'not_configured' ? 'No reference builder AI organization is configured.'
    : reference.status === 'unavailable' ? `Reference builder AI evaluation is unavailable (${reference.reason}).`
      : reference.thresholdsMet ? undefined : 'Reference builder AI scores are below the expected thresholds.'
  if (warning) process.stdout.write(`::warning::${warning}\n`)
}, process.env.WRONGFORM_AI_EVAL_REFERENCE_MODEL ? 14_400_000 : 25 * 60_000)
