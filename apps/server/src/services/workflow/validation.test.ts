import { v } from '@oxog/vld'
import { createRegistryCatalog, emptySchema, newId, workflowActionSummaryKeysSchema } from '@wrongform/kernel'
import type { WorkflowDefinition } from '@wrongform/workflow-engine'
import { expect, test } from 'vitest'
import { checkWorkflowPublication } from './validation.js'

function fixture() {
  const registries = createRegistryCatalog(() => new Set(['test-steps']))
  const configSchema = v.strictObject({ enabled: v.boolean() })
  const definition: WorkflowDefinition = {
    version: 1, start: 'st_check', condition: 'true', trigger: { kind: 'manual' },
    steps: { st_check: { id: 'st_check', type: 'test-steps/action', name: { en: 'Check' }, config: { enabled: true },
      transitions: [{ on: 'done', to: '$end', when: '$submission.number > 0' }] } },
    settings: { allowCancel: true, tracking: { enabled: false, showSteps: 'none' } },
  }
  const action = { name: 'action', category: 'automatic', configSchema, outcomes: ['done'] }
  registries.workflowSteps.register('test-steps', action)
  return { definition, check: (next: WorkflowDefinition) =>
    checkWorkflowPublication(next, emptySchema('en'), registries, new Set(['test-steps'])) }
}

test('checks selected definitions, built-in expression scope and result types at publication', () => {
  const { definition, check } = fixture()
  expect(check(definition).success).toBe(true)
  expect(check({ ...definition, condition: '"text"' })).toMatchObject({
    success: false, error: expect.arrayContaining([{ code: 'expr.type', path: ['condition'] }]),
  })
  expect(check({ ...definition, condition: '$submission.noSuchField' })).toMatchObject({
    success: false, error: expect.arrayContaining([{ code: 'expr.unknown_ref', path: ['condition'] }]),
  })
  expect(check({ ...definition, start: 'st_missing' })).toMatchObject({
    success: false, error: expect.arrayContaining([{ code: 'workflow.missing_start', path: ['start'] }]),
  })
})

test('checks that configured outcome statuses exist in the current form publication', () => {
  const { definition, check } = fixture()
  expect(check({ ...definition, settings: { ...definition.settings, endStatus: { completed: 'closed' } } }).success).toBe(true)
  expect(check({ ...definition, settings: { ...definition.settings, endStatus: { completed: 'retired' } } })).toMatchObject({
    success: false, error: expect.arrayContaining([{ code: 'workflow.invalid_end_status', path: ['settings', 'endStatus', 'completed'] }]),
  })
})

test('rejects external summary selection from sensitive or unavailable fields at publication', () => {
  const plugin = 'workflow-core-steps'
  const registries = createRegistryCatalog(() => new Set([plugin]))
  const approval = { name: 'approval', category: 'human', outcomes: ['approved'],
    configSchema: v.strictObject({ summaryKeys: workflowActionSummaryKeysSchema }) }
  registries.workflowSteps.registerForReload(plugin, approval)
  const form = emptySchema('en')
  const visible = newId('nd')
  const sensitive = newId('nd')
  const base = { type: 'core-fields/text', typeVersion: 1, props: {}, layout: { span: 12 }, kind: 'field' } as const
  const supplied = { ...form, pages: form.pages.map(page => ({ ...page, children: [visible, sensitive] })), nodes: {
    [visible]: { ...base, id: visible, key: 'amount' },
    [sensitive]: { ...base, id: sensitive, key: 'secret', sensitive: true },
  } }
  function check(summaryKeys: string[]) {
    const definition: WorkflowDefinition = {
      version: 1, start: 'st_check', trigger: { kind: 'manual' },
      steps: { st_check: { id: 'st_check', type: 'workflow-core-steps/approval', name: { en: 'Check' },
        config: { summaryKeys }, transitions: [{ on: 'approved', to: '$end' }] } },
      settings: { allowCancel: true, tracking: { enabled: false, showSteps: 'none' } },
    }
    return checkWorkflowPublication(definition, supplied, registries, new Set([plugin]))
  }
  expect(check(['amount']).success).toBe(true)
  expect(check(['amount', 'secret', 'removed'])).toMatchObject({
    success: false, error: [
      { code: 'workflow.summary_field_unavailable', path: ['steps', 'st_check', 'config', 'summaryKeys', 1] },
      { code: 'workflow.summary_field_unavailable', path: ['steps', 'st_check', 'config', 'summaryKeys', 2] },
    ],
  })
})
