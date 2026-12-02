import type { EngineRegistry } from '@wrongform/engine'
import { expect, test } from 'vitest'
import { draft, field, transaction } from '../ops/fixtures/draft.js'
import { reviewAiProposal } from './review.js'

const registry: EngineRegistry = {
  fields: new Map([['core-fields/text', { kind: 'field', exprType: 'string' }],
    ['core-fields/section', { kind: 'section', exprType: 'record' }]]),
  functions: new Map(),
}

const text = { ...field('nd_07'), label: { en: 'Department' } }

test('shows selected additions, changes and removals in source and proposed schema views', () => {
  const source = draft()
  const tx = transaction('suggestion', [
    { kind: 'node.insert', node: text, parent: { page: 'pg_01' }, descendants: [], index: 0 },
    { kind: 'node.set', nodeId: 'nd_02', path: ['label', 'en'], value: 'Contact' },
    { kind: 'node.delete', nodeId: 'nd_01' },
    { kind: 'form.set', path: ['print', 'showQr'], value: true },
  ])
  const selected = new Set(tx.ops.slice(0, 3).map(op => op.opId))
  const plan = reviewAiProposal(source, tx, selected, undefined, registry)
  expect(plan.canApply).toBe(true)
  expect(plan.issues).toEqual([])
  expect(plan.ops.map(item => item.opId)).toEqual([...selected])
  expect(plan.preview.nodes.nd_07?.label).toEqual({ en: 'Department' })
  expect(plan.preview.nodes.nd_02?.label).toEqual({ en: 'Contact' })
  expect(plan.preview.nodes.nd_01).toBeUndefined()
  expect(plan.preview.print.showQr).toBe(false)
  expect([...plan.originalGhosts]).toEqual([['nd_01', 'removed'], ['nd_02', 'changed']])
  expect([...plan.proposedGhosts]).toEqual([['nd_02', 'changed'], ['nd_07', 'added']])
  expect(source).toEqual(draft())
})

test('blocks a selection that loses a required operation target or a WFX reference', () => {
  const source = draft()
  const tx = transaction('depends', [
    { kind: 'node.insert', node: text, parent: { page: 'pg_01' }, descendants: [], index: 0 },
    { kind: 'node.set', nodeId: 'nd_07', path: ['label', 'en'], value: 'Department name' },
    { kind: 'node.set', nodeId: 'nd_02', path: ['logic', 'visible'], value: "nd_07 == 'Sales'" },
  ])
  const noInsert = new Set(tx.ops.slice(1).map(op => op.opId))
  const invalidOperation = reviewAiProposal(source, tx, noInsert, undefined, registry)
  expect(invalidOperation.canApply).toBe(false)
  expect(invalidOperation.issues).toEqual([{ kind: 'operation', opId: 'depends-1',
    error: { code: 'target_deleted', path: ['nodes', 'nd_07'] } }])

  const invalidRule = reviewAiProposal(source, tx, new Set(['depends-2']), undefined, registry)
  expect(invalidRule.canApply).toBe(false)
  expect(invalidRule.issues).toEqual([{ kind: 'schema', issue: expect.objectContaining({ code: 'expr.unknown_ref' }) }])

  const complete = reviewAiProposal(source, tx, new Set(tx.ops.map(op => op.opId)), undefined, registry)
  expect(complete.canApply).toBe(true)
  expect(complete.preview.nodes.nd_07?.label).toEqual({ en: 'Department name' })
})

test('recognizes settings-only changes and leaves an empty or ineffective review uncommittable', () => {
  const source = draft()
  const tx = transaction('settings', [
    { kind: 'form.set', path: ['print', 'showQr'], value: true },
    { kind: 'form.set', path: ['print', 'showEmpty'], value: false },
  ])
  const settings = reviewAiProposal(source, tx, new Set(['settings-0']), undefined, registry)
  expect(settings.canApply).toBe(true)
  expect(settings.changes.settings).toEqual([['print', 'showQr']])
  expect(settings.proposedGhosts.size).toBe(0)
  expect(reviewAiProposal(source, tx, new Set(['settings-1']), undefined, registry).canApply).toBe(false)
  expect(reviewAiProposal(source, tx, new Set(), undefined, registry).preview).toBe(source)
})
