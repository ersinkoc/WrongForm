import { v } from '@oxog/vld'
import type { NodeId } from '@wrongform/schema'
import { expect, test } from 'vitest'
import { rebase, transform, transformTx } from '../index.js'
import type { Op, RevisionedOp } from '../index.js'
import { draft, field, transaction } from './fixtures/draft.js'

const insert = (id: NodeId, index: number): Op => ({ kind: 'node.insert', node: field(id), descendants: [], parent: { page: 'pg_01' }, index })
const entry = (op: Op, rev = 1, txId = 'remote'): RevisionedOp => ({ rev, txId, opId: `${txId}-${rev}`, op })

test('keeps concurrent language additions and skips a language already added elsewhere', () => {
  const form = draft()
  const addFrench: Op = { kind: 'form.locale.add', locale: 'fr-CA' }
  const addTurkish: Op = { kind: 'form.locale.add', locale: 'tr' }
  const local = transaction('languages', [addFrench])
  expect(transformTx(form, local, [entry(addTurkish)])).toMatchObject({
    success: true,
    data: { schema: { settings: { locales: ['en', 'tr', 'fr-CA'] } }, transaction: { ops: local.ops }, skipped: [] },
  })
  expect(transformTx(form, local, [entry({ ...addFrench, locale: 'fr-ca' })])).toMatchObject({
    success: true, data: { schema: { settings: { locales: ['en', 'fr-ca'] } }, transaction: { ops: [] }, skipped: ['languages-0'] },
  })
})

test('gives remote insertions priority and shifts only around preceding removals', () => {
  const form = draft()
  const incoming = insert('nd_07', 1)
  expect(transform(form, incoming, insert('nd_08', 0))).toMatchObject({ success: true, data: { index: 2 } })
  expect(transform(form, incoming, insert('nd_08', 1))).toMatchObject({ success: true, data: { index: 2 } })
  expect(transform(form, incoming, insert('nd_08', 2))).toMatchObject({ success: true, data: { index: 1 } })
  expect(transform(form, incoming, { kind: 'node.delete', nodeId: 'nd_01' })).toMatchObject({ success: true, data: { index: 0 } })
  expect(transform(form, incoming, { kind: 'node.delete', nodeId: 'nd_02' })).toMatchObject({ success: true, data: { index: 1 } })
  expect(transform(form, incoming, { kind: 'node.move', nodeId: 'nd_03', parent: { page: 'pg_01' }, index: 0 }))
    .toMatchObject({ success: true, data: { index: 2 } })
  expect(transform(form, incoming, { kind: 'node.move', nodeId: 'nd_01', parent: { page: 'pg_02' }, index: 0 }))
    .toMatchObject({ success: true, data: { index: 0 } })
})

test('adjusts a moved item in each list after removing its own source', () => {
  const form = draft()
  const incoming: Op = { kind: 'node.move', nodeId: 'nd_01', parent: { page: 'pg_01' }, index: 1 }
  expect(transform(form, incoming, insert('nd_08', 2))).toMatchObject({ success: true, data: { index: 2 } })
  expect(transform(form, incoming, { kind: 'node.move', nodeId: 'nd_01', parent: { page: 'pg_01' }, index: 2 }))
    .toMatchObject({ success: true, data: { index: 1 } })
  expect(transform(form, incoming, { kind: 'node.move', nodeId: 'nd_01', parent: { page: 'pg_02' }, index: 0 }))
    .toMatchObject({ success: true, data: { index: 1 } })
})

test('handles deleted ancestors, missing destinations and cycles formed by a concurrent move', () => {
  const form = draft()
  const removal: Op = { kind: 'node.delete', nodeId: 'nd_04' }
  for (const change of [
    { kind: 'node.set', nodeId: 'nd_06', path: ['label'], value: { en: 'Later' } },
    { kind: 'node.unset', nodeId: 'nd_06', path: ['label'] },
    { kind: 'node.changeType', nodeId: 'nd_06', type: 'core-fields/number', typeVersion: 1, props: {} },
    { kind: 'node.move', nodeId: 'nd_06', parent: { page: 'pg_01' }, index: 0 },
  ] satisfies Op[]) {
    expect(transform(form, change, removal, () => ({ kind: 'field', propsSchema: v.record(v.unknown()) })))
      .toMatchObject({ success: false, error: { code: 'target_deleted' } })
  }
  expect(transform(form, { kind: 'node.delete', nodeId: 'nd_06' }, removal)).toMatchObject({ success: true, data: null })
  expect(transform(form, { kind: 'node.insert', node: field('nd_07'), descendants: [], parent: { node: 'nd_04' }, index: 0 }, removal))
    .toMatchObject({ success: false, error: { code: 'parent_deleted' } })
  expect(transform(form, { kind: 'node.move', nodeId: 'nd_01', parent: { node: 'nd_04' }, index: 0 }, removal))
    .toMatchObject({ success: false, error: { code: 'parent_deleted' } })
  expect(transform(form, { kind: 'node.move', nodeId: 'nd_04', parent: { node: 'nd_05' }, index: 0 },
    { kind: 'node.move', nodeId: 'nd_05', parent: { node: 'nd_04' }, index: 0 })).toMatchObject({ success: false, error: { code: 'cycle' } })
})

test('uses server order for competing writes, including paths that overlap', () => {
  const form = draft()
  const write: Op = { kind: 'node.set', nodeId: 'nd_01', path: ['logic', 'required'], value: true }
  expect(transform(form, write, { kind: 'node.set', nodeId: 'nd_01', path: ['logic'], value: { required: false } }))
    .toMatchObject({ success: true, data: write })
  expect(transform(form, write, { ...write, value: false })).toMatchObject({ success: true, data: write })
  const formWrite: Op = { kind: 'form.set', path: ['print', 'showQr'], value: false }
  expect(transform(form, formWrite, { ...formWrite, value: true })).toMatchObject({ success: true, data: formWrite })
})

test('protects a replaced validation list from another replacement at the same revision', () => {
  const form = draft()
  const remote: Op = { kind: 'node.set', nodeId: 'nd_01', path: ['validations'],
    value: [{ id: 'core-validators/min-length', params: { length: 5 } }] }
  const local: Op = { kind: 'node.set', nodeId: 'nd_01', path: ['validations'],
    value: [{ id: 'core-validators/max-length', params: { length: 20 } }] }
  expect(transformTx(form, transaction('rules', [local]), [entry(remote)])).toMatchObject({
    success: false,
    error: { code: 'op_rejected', error: { code: 'revision_changed', path: ['nodes', 'nd_01', 'validations'] } },
  })
  expect(transform(form, local, { kind: 'node.set', nodeId: 'nd_01', path: ['label', 'en'], value: 'New caption' }))
    .toMatchObject({ success: true, data: local })
})

test('applies the same rules to pages and their children', () => {
  const form = draft()
  const newPage: Op = { kind: 'page.insert', index: 1, page: { id: 'pg_03', children: [] } }
  const removed: Op = { kind: 'page.delete', pageId: 'pg_02' }
  expect(transform(form, newPage, { kind: 'page.insert', index: 1, page: { id: 'pg_04', children: [] } }))
    .toMatchObject({ success: true, data: { index: 2 } })
  expect(transform(form, newPage, { kind: 'page.delete', pageId: 'pg_01' })).toMatchObject({ success: true, data: { index: 0 } })
  expect(transform(form, { kind: 'page.move', pageId: 'pg_01', index: 1 }, { kind: 'page.insert', index: 2, page: { id: 'pg_04', children: [] } }))
    .toMatchObject({ success: true, data: { index: 2 } })
  expect(transform(form, removed, removed)).toMatchObject({ success: true, data: null })
  expect(transform(form, { kind: 'page.set', pageId: 'pg_02', path: ['visible'], value: 'true' }, removed))
    .toMatchObject({ success: false, error: { code: 'target_deleted' } })
  expect(transform(form, { kind: 'node.insert', node: field('nd_07'), descendants: [], parent: { node: 'nd_04' }, index: 0 }, removed))
    .toMatchObject({ success: false, error: { code: 'parent_deleted' } })
})

test('projects all operations in a transaction without losing their dependencies', () => {
  const form = draft()
  const tx = transaction('local', [insert('nd_07', 1), insert('nd_09', 2), { kind: 'node.set', nodeId: 'nd_07', path: ['sensitive'], value: true }])
  expect(transformTx(form, tx, [entry(insert('nd_08', 1))])).toMatchObject({ success: true, data: {
    transaction: { txId: 'local', baseRev: 1, ops: [{ op: { index: 2 } }, { op: { index: 3 } }, { op: { nodeId: 'nd_07' } }] },
    schema: { pages: [{ children: ['nd_01', 'nd_08', 'nd_07', 'nd_09', 'nd_02', 'nd_03'] }, form.pages[1]] },
  } })
  const failed = transaction('local', [insert('nd_07', 1), { kind: 'node.set', nodeId: 'nd_01', path: ['sensitive'], value: true }])
  expect(transformTx(form, failed, [entry({ kind: 'node.delete', nodeId: 'nd_01' })])).toMatchObject({ success: false,
    error: { code: 'op_rejected', txId: 'local', opId: 'local-1', error: { code: 'target_deleted' } } })
  expect(transformTx(form, tx, [entry(insert('nd_08', 1), 2)])).toMatchObject({ success: false, error: { code: 'resync_required', rev: 1 } })
})

test('aligns acknowledged inserts and drops a rejected batch without dropping independent work', () => {
  const form = draft()
  const first = transaction('first', [insert('nd_07', 1)])
  const second = transaction('second', [insert('nd_09', 1)])
  expect(rebase(form, 0, [first, second], [entry(insert('nd_08', 1)), entry(insert('nd_07', 2), 2, 'first')])).toMatchObject({ success: true,
    data: { revision: 2, pending: [{ txId: 'second', baseRev: 2, ops: [{ op: { index: 2 } }] }],
      schema: { pages: [{ children: ['nd_01', 'nd_08', 'nd_09', 'nd_07', 'nd_02', 'nd_03'] }, form.pages[1]] } } })
  const rejected = transaction('atomic', [insert('nd_07', 1), { kind: 'node.set', nodeId: 'nd_01', path: ['sensitive'], value: true }])
  const dependency = transaction('dependency', [{ kind: 'node.set', nodeId: 'nd_07', path: ['sensitive'], value: true }])
  const independent = transaction('independent', [insert('nd_08', 2)])
  expect(rebase(form, 0, [rejected, dependency, independent], [entry({ kind: 'node.delete', nodeId: 'nd_01' })])).toMatchObject({ success: true,
    data: { pending: [{ txId: 'independent' }], rejected: [{ txId: 'atomic' }, { txId: 'dependency' }],
      schema: { pages: [{ children: ['nd_08', 'nd_02', 'nd_03'] }, form.pages[1]] } } })
})

test('preserves variable positions across concurrent inserts, updates and deletions', () => {
  const form = { ...draft(), variables: [{ name: 'first', value: '1' }, { name: 'last', value: '2' }] }
  const upsert: Op = { kind: 'variable.upsert', variable: { name: 'middle', value: '3' }, index: 1 }
  expect(transform(form, upsert, { ...upsert, variable: { name: 'other', value: '4' } }))
    .toMatchObject({ success: true, data: { index: 2 } })
  expect(transform(form, upsert, { ...upsert, index: 2 })).toMatchObject({
    success: true, data: { kind: 'variable.upsert', variable: upsert.variable },
  })
  const overwritten = transformTx(form, transaction('local', [upsert]), [entry({ ...upsert, index: 2 })])
  expect(overwritten.success && overwritten.data.transaction.ops[0]?.op).toEqual({ kind: 'variable.upsert', variable: upsert.variable })
  expect(overwritten.success && overwritten.data.schema.variables.map(variable => variable.name)).toEqual(['first', 'last', 'middle'])

  const remove: Op = { kind: 'variable.delete', name: 'first' }
  const subsequent: Op = { ...upsert, index: 0 }
  expect(transformTx(form, transaction('local', [remove, subsequent]), [entry(remove)]))
    .toMatchObject({ success: true, data: { skipped: ['local-0'],
      transaction: { ops: [{ opId: 'local-1', op: { index: 0 } }] },
      schema: { variables: [upsert.variable, form.variables[1]] } } })
  expect(transform(form, { ...upsert, variable: { name: 'first', value: '5' }, index: 0 }, remove))
    .toMatchObject({ success: true, data: { index: 0 } })
})

test('keeps processing the queue after an explicit server rejection without new revisions', () => {
  const form = draft()
  const dismissed = transaction('dismissed', [insert('nd_07', 0)])
  const independent = transaction('independent', [insert('nd_08', 1)])
  expect(rebase(form, 0, [dismissed, independent], [], undefined, ['dismissed'])).toMatchObject({
    success: true, data: { revision: 0, pending: [{ txId: 'independent', ops: [{ op: { index: 0 } }] }],
      schema: { pages: [{ children: ['nd_08', 'nd_01', 'nd_02', 'nd_03'] }, form.pages[1]] } },
  })
})

test('keeps pending coordinates when a committed local insert is later moved in the same broadcast', () => {
  const form = draft()
  const firstOp = insert('nd_07', 1)
  const first = transaction('first', [firstOp])
  const second = transaction('second', [insert('nd_08', 1)])
  const remote = [entry(firstOp, 1, 'first'), entry({ kind: 'node.move', nodeId: 'nd_07', parent: { page: 'pg_01' }, index: 3 }, 2)]
  expect(rebase(form, 0, [first, second], remote)).toMatchObject({
    success: true, data: { pending: [{ txId: 'second', baseRev: 2, ops: [{ op: { index: 1 } }] }],
      schema: { pages: [{ children: ['nd_01', 'nd_08', 'nd_02', 'nd_03', 'nd_07'] }, form.pages[1]] } },
  })
})

test('reports invalid local operations and asks for resync on invalid committed history', () => {
  const form = draft()
  const invalid = insert('nd_07', 500)
  expect(transform(form, invalid, insert('nd_08', 0))).toMatchObject({ success: false, error: { code: 'invalid_index' } })
  expect(transform(form, insert('nd_08', 0), invalid)).toMatchObject({ success: false, error: { code: 'invalid_index' } })
  expect(transformTx(form, transaction('local', [insert('nd_09', 0), invalid]), []))
    .toMatchObject({ success: false, error: { code: 'op_rejected', opId: 'local-1', error: { code: 'invalid_index' } } })
  expect(rebase(form, 0, [], [entry(insert('nd_08', 0)), entry(invalid, 2)]))
    .toMatchObject({ success: false, error: { code: 'resync_required', rev: 2 } })
})
