import { Err, Ok } from '@oxog/vld'
import { expect, test, vi } from 'vitest'
import { apply, createBuilderStore, draftRequestSchema, transformTx } from '../index.js'
import type { BuilderRejection, BuilderTransport, Op, RevisionedOp, Transaction, TransportFailure } from '../index.js'
import { draft, transaction } from '../ops/fixtures/draft.js'

const set = (value: boolean): Op => ({ kind: 'form.set', path: ['print', 'showQr'], value })
const remove: Op = { kind: 'node.delete', nodeId: 'nd_01' }

function authority(base = draft()) {
  const snapshots = [base]
  const history: RevisionedOp[] = []
  const submissions: Transaction[] = []
  const receipts = new Map<string, Awaited<ReturnType<BuilderTransport['submit']>>>()
  const listeners = new Set<() => void>()
  let head = base
  const transport: BuilderTransport = {
    async getOps(sinceRev) {
      return Ok({ rev: history.length, items: history.slice(sinceRev) })
    },
    async submit(tx) {
      submissions.push(tx)
      const previous = receipts.get(tx.txId)
      if (previous) return previous
      const original = snapshots[tx.baseRev]
      if (!original) throw new Error('Missing fixture revision')
      const projected = transformTx(original, tx, history.slice(tx.baseRev))
      if (!projected.success) {
        if (projected.error.code === 'resync_required') return Err({ code: 'resync_required' })
        const result = Ok({ rev: history.length, applied: [], rejected: [{ opId: projected.error.opId, code: projected.error.error.code }] })
        receipts.set(tx.txId, result)
        return result
      }
      const applied: RevisionedOp[] = []
      for (const envelope of projected.data.transaction.ops) {
        const result = apply(head, envelope.op)
        if (!result.success) throw new Error('The server could not apply the projected operation')
        head = result.data.schema
        const entry = { ...envelope, txId: tx.txId, rev: history.length + 1 }
        history.push(entry)
        applied.push(entry)
        snapshots.push(head)
      }
      const result = Ok({ rev: history.length, applied, rejected: [] })
      receipts.set(tx.txId, result)
      for (const listener of listeners) listener()
      return result
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
  }
  return { transport, submissions, history, listeners, schema: () => head }
}

test('bounds draft operation labels without splitting a Unicode character or changing the edited field', () => {
  const store = createBuilderStore({ schema: draft(), rev: 0 })
  const prefix = 'a'.repeat(199)
  const fieldLabel = `${prefix}🌱 suffix`
  store.dispatch([{ kind: 'node.set', nodeId: 'nd_01', path: ['label', 'en'], value: fieldLabel }], { label: fieldLabel })
  const [submitted] = store.getSnapshot().pending
  if (!submitted) throw new Error('Expected the label edit in the draft queue')
  const { baseRev, ...tx } = submitted
  expect(draftRequestSchema.safeParse({ baseRev, tx }).success).toBe(true)
  expect(tx.label).toBe(`${prefix}🌱`)
  expect(store.getSnapshot().schema.nodes.nd_01?.label?.en).toBe(fieldLabel)
  store.dispatch([set(true)], { label: 'a\uD800b' })
  expect(store.getSnapshot().pending[1]?.label).toBe('a\uFFFDb')
})

test('flushes 50 offline edits in authoring order and maintains a stable snapshot', async () => {
  const schema = draft()
  const store = createBuilderStore({ schema, rev: 0 })
  expect(store.getSnapshot()).toBe(store.getSnapshot())
  let changes = 0
  const unsubscribe = store.subscribe(() => { changes += 1 })
  for (let index = 0; index < 50; index++) store.dispatch([set(index % 2 === 0)], { label: String(index) })
  expect(store.getSnapshot()).toMatchObject({ rev: 0, schema: { print: { showQr: false } } })
  expect(store.getSnapshot().pending).toHaveLength(50)
  expect(changes).toBe(50)
  const server = authority(schema)
  const close = store.connect(server.transport)
  await expect.poll(() => store.getSnapshot().rev).toBe(50)
  expect(store.getSnapshot().pending).toEqual([])
  expect(store.getSnapshot().schema).toEqual(server.schema())
  expect(server.submissions.map(tx => [tx.baseRev, tx.label])).toEqual(Array.from({ length: 50 }, (_, index) => [index, String(index)]))
  unsubscribe()
  close()
  expect(server.listeners.size).toBe(0)
})

test('retries the same submitted body after the server commits and the reply is lost', async () => {
  const schema = draft()
  const errors: TransportFailure[] = []
  const store = createBuilderStore({ schema, rev: 0, onSyncError: error => { errors.push(error) } })
  const server = authority(schema)
  store.dispatch([set(true)])
  store.dispatch([set(false)])
  store.connect({
    getOps: server.transport.getOps,
    async submit(tx, signal) {
      await server.transport.submit(tx, signal)
      return Err({ code: 'offline' })
    },
  })
  await expect.poll(() => errors).toEqual([{ code: 'offline' }])
  expect(store.getSnapshot().pending).toHaveLength(2)
  await server.transport.submit(transaction('other', [{ kind: 'node.set', nodeId: 'nd_02', path: ['sensitive'], value: true }], 1),
    new AbortController().signal)
  const close = store.connect(server.transport)
  await expect.poll(() => store.getSnapshot().rev).toBe(3)
  expect(server.submissions[2]).toEqual(server.submissions[0])
  expect(server.submissions[3]?.baseRev).toBe(2)
  expect(store.getSnapshot().schema).toEqual(server.schema())
  expect(store.getSnapshot().pending).toEqual([])
  close()
})

test('rejects atomic local edits, preserves independent pending edits and cleans the selection', async () => {
  const schema = draft()
  const rejected: BuilderRejection[] = []
  const store = createBuilderStore({ schema, rev: 0, onRejected: error => { rejected.push(error) } })
  const server = authority(schema)
  const origin = store.getSnapshot()
  store.dispatch([set(true), { kind: 'page.move', pageId: 'pg_01', index: 20 }])
  expect(store.getSnapshot()).toBe(origin)
  expect(rejected.map(item => item.code)).toEqual(['invalid_index'])
  store.select(['nd_01', 'nd_01', 'nd_09'])
  store.select(['nd_02'], 'add')
  store.select(['nd_02', 'nd_03'], 'toggle')
  expect(store.getSnapshot().selection).toEqual(['nd_01', 'nd_03'])
  store.dispatch([{ kind: 'node.set', nodeId: 'nd_01', path: ['sensitive'], value: true }])
  store.dispatch([set(true)])
  await server.transport.submit(transaction('remote-delete', [remove]), new AbortController().signal)
  const close = store.connect(server.transport)
  await expect.poll(() => store.getSnapshot().rev).toBe(2)
  expect(rejected.map(item => item.code)).toEqual(['invalid_index', 'target_deleted'])
  expect(store.getSnapshot().selection).toEqual(['nd_03'])
  expect(store.getSnapshot().schema).toEqual(server.schema())
  expect(server.history).toHaveLength(2)
  close()
})

test('submits reviewed AI operations from their source revision and records their receipt before later local edits', async () => {
  const schema = draft()
  const server = authority(schema)
  await server.transport.submit(transaction('remote-delete', [remove]), new AbortController().signal)
  const store = createBuilderStore({ schema, rev: 0 })
  let release = () => {}
  const gate = new Promise<void>(resolve => { release = resolve })
  let submitted = false
  const settled = vi.fn(() => {
    expect(store.getSnapshot().schema.nodes.nd_02?.label).toEqual({ en: 'Contact details' })
  })
  const stop = store.connect({
    ...server.transport,
    async submit(tx, signal) {
      if (tx.source === 'ai') {
        submitted = true
        await gate
      }
      return server.transport.submit(tx, signal)
    },
  })
  const proposal = { ...transaction('ai-accepted', [
    { kind: 'node.set', nodeId: 'nd_02', path: ['label', 'en'], value: 'Contact details' },
  ]), source: 'ai' as const }
  try {
    expect(store.submitAiProposal(proposal, settled)).toBe(true)
    await expect.poll(() => submitted).toBe(true)
    expect(store.getSnapshot().rev).toBe(1)
    expect(store.getSnapshot().schema.nodes.nd_02?.label).toBeUndefined()
    expect(store.getSnapshot().pending[0]).toEqual(proposal)
    expect(store.submitAiProposal(proposal)).toBe(false)
    expect(settled).not.toHaveBeenCalled()
    store.dispatch([set(true)])
    expect(store.getSnapshot().schema.print.showQr).toBe(true)
  } finally { release() }
  try {
    await expect.poll(() => store.getSnapshot().rev).toBe(3)
    expect(settled).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ rev: 2, rejected: [] }))
    expect(server.submissions.map(tx => [tx.source, tx.baseRev])).toEqual([['user', 0], ['ai', 0], ['user', 2]])
    expect(store.getSnapshot().schema).toEqual(server.schema())
    expect(store.getSnapshot().schema.nodes.nd_01).toBeUndefined()
    expect(store.getSnapshot().schema.nodes.nd_02?.label).toEqual({ en: 'Contact details' })
    store.undo()
    await expect.poll(() => store.getSnapshot().rev).toBe(4)
    store.undo()
    await expect.poll(() => store.getSnapshot().rev).toBe(5)
    expect(store.getSnapshot().schema.nodes.nd_02?.label).toBeUndefined()
    expect(store.getSnapshot().schema.nodes.nd_01).toBeUndefined()
  } finally { stop() }
})

test('reports the server rejection for an AI target that was deleted during review', async () => {
  const schema = draft()
  const server = authority(schema)
  await server.transport.submit(transaction('remote-delete', [remove]), new AbortController().signal)
  const rejections: BuilderRejection[] = []
  const store = createBuilderStore({ schema, rev: 0, onRejected: error => { rejections.push(error) } })
  const stop = store.connect(server.transport)
  try {
    await expect.poll(() => store.getSnapshot().rev).toBe(1)
    const proposal = { ...transaction('ai-rejected', [
      { kind: 'node.set', nodeId: 'nd_01', path: ['label', 'en'], value: 'Updates' },
    ]), source: 'ai' as const }
    const settled = vi.fn()
    expect(store.submitAiProposal(proposal, settled)).toBe(true)
    await expect.poll(() => store.getSnapshot().pending.length).toBe(0)
    expect(settled).toHaveBeenCalledExactlyOnceWith({ rev: 1, applied: [],
      rejected: [{ opId: proposal.ops[0]?.opId, code: 'target_deleted' }] })
    expect(server.submissions.at(-1)).toEqual(proposal)
    expect(rejections).toEqual([{ txId: proposal.txId, opId: proposal.ops[0]?.opId, code: 'target_deleted' }])
    expect(store.getSnapshot().rev).toBe(1)
    expect(store.getSnapshot().schema).toEqual(server.schema())
    expect(store.canUndo()).toBe(false)
  } finally { stop() }
})

test('reports an unconfirmed AI submission when loading a recovered draft without its receipt', async () => {
  const schema = draft()
  const server = authority(schema)
  const store = createBuilderStore({ schema, rev: 0 })
  const settled = vi.fn()
  const stop = store.connect({ ...server.transport,
    async submit() { return Err({ code: 'resync_required' }) },
    async getDraft() { return Ok({ schema, rev: 12 }) },
  })
  const proposal = { ...transaction('ai-unconfirmed', [set(true)]), source: 'ai' as const }
  try {
    expect(store.submitAiProposal(proposal, settled)).toBe(true)
    await expect.poll(() => store.getSnapshot().rev).toBe(12)
    expect(settled).toHaveBeenCalledExactlyOnceWith(undefined)
    expect(store.getSnapshot().schema).toEqual(schema)
    expect(store.getSnapshot().recovery[0]?.pending).toEqual([proposal])
    expect(store.getSnapshot().pending).toEqual([])
    expect(store.canUndo()).toBe(false)
  } finally { stop() }
})

test('drops a transaction with an empty rejected receipt and sends the next edit', async () => {
  const schema = draft()
  const server = authority(schema)
  const rejected: BuilderRejection[] = []
  const store = createBuilderStore({ schema, rev: 0, onRejected: error => { rejected.push(error) } })
  store.dispatch([set(true)])
  store.dispatch([{ kind: 'node.set', nodeId: 'nd_02', path: ['sensitive'], value: true }])
  let rejectedFirst = false
  const close = store.connect({
    ...server.transport,
    async submit(tx, signal) {
      const op = tx.ops[0]
      if (rejectedFirst || !op) return server.transport.submit(tx, signal)
      rejectedFirst = true
      return Ok({ rev: 0, applied: [], rejected: [{ opId: op.opId, code: 'policy.invalid', path: ['print'] }] })
    },
  })
  await expect.poll(() => store.getSnapshot().rev).toBe(1)
  expect(store.getSnapshot().schema.print.showQr).toBe(false)
  expect(rejected).toEqual([expect.objectContaining({ code: 'policy.invalid', path: ['print'] })])
  expect(store.canUndo()).toBe(true)
  store.undo()
  await expect.poll(() => store.getSnapshot().rev).toBe(2)
  expect(store.canUndo()).toBe(false)
  close()
})

test('catches up before accepting a receipt preceded by an unseen remote commit', async () => {
  const schema = draft()
  const server = authority(schema)
  const store = createBuilderStore({ schema, rev: 0 })
  store.dispatch([set(true)])
  let first = true
  const queries: number[] = []
  const close = store.connect({
    async getOps(rev, signal) {
      queries.push(rev)
      return server.transport.getOps(rev, signal)
    },
    async submit(tx, signal) {
      if (first) {
        first = false
        await server.transport.submit(transaction('concurrent', [{ kind: 'node.set', nodeId: 'nd_02', path: ['sensitive'], value: true }]), signal)
      }
      return server.transport.submit(tx, signal)
    },
  })
  await expect.poll(() => store.getSnapshot().rev).toBe(2)
  expect(queries).toEqual([0, 0])
  expect(store.getSnapshot().schema).toEqual(server.schema())
  expect(store.getSnapshot().pending).toEqual([])
  close()
})

test('keeps the submitted edit when the receipt identifies an unrelated operation', async () => {
  const schema = draft()
  const errors: TransportFailure[] = []
  const store = createBuilderStore({ schema, rev: 0, onSyncError: error => { errors.push(error) } })
  store.dispatch([set(true)])
  store.connect({
    async getOps() { return Ok({ rev: 0, items: [] }) },
    async submit(tx) {
      return Ok({ applied: [{ opId: 'unrelated', op: set(false), rev: 1, txId: tx.txId }], rejected: [], rev: 1 })
    },
  })
  await expect.poll(() => errors).toEqual([{ code: 'resync_required' }])
  expect(store.getSnapshot().pending).toHaveLength(1)
  expect(store.getSnapshot().schema.print.showQr).toBe(true)
})

test('keeps unsent edits across history gaps and ignores responses from a replaced connection', async () => {
  const schema = draft()
  const errors: TransportFailure[] = []
  const store = createBuilderStore({ schema, rev: 0, onSyncError: error => { errors.push(error) } })
  const server = authority(schema)
  store.dispatch([set(true)])
  store.connect({ ...server.transport, async getOps() { return Ok({ rev: 2, items: [] }) } })
  await expect.poll(() => errors).toEqual([{ code: 'resync_required' }])
  expect(store.getSnapshot()).toMatchObject({ rev: 0, pending: [expect.any(Object)], schema: { print: { showQr: true } } })
  let release!: (reply: Awaited<ReturnType<BuilderTransport['submit']>>) => void
  const delayed = new Promise<Awaited<ReturnType<BuilderTransport['submit']>>>(resolve => { release = resolve })
  let runningSignal: AbortSignal | undefined
  const stop = store.connect({
    ...server.transport,
    submit(_tx, signal) {
      runningSignal = signal
      return delayed
    },
  })
  await expect.poll(() => runningSignal).toBeDefined()
  const active = store.connect(server.transport)
  expect(runningSignal?.aborted).toBe(true)
  stop()
  await expect.poll(() => store.getSnapshot().rev).toBe(1)
  release(Err({ code: 'offline' }))
  await server.transport.submit(transaction('notification', [set(false)], 1), new AbortController().signal)
  await expect.poll(() => store.getSnapshot().rev).toBe(2)
  expect(store.getSnapshot().schema.print.showQr).toBe(false)
  expect(errors).toHaveLength(1)
  active()
})

const label = (nodeId: 'nd_01' | 'nd_02', value: string): Op => ({ kind: 'node.set', nodeId, path: ['label', 'en'], value })
const remote = (server: ReturnType<typeof authority>, id: string, ops: Op[]) =>
  server.transport.submit(transaction(id, ops, server.history.length), new AbortController().signal)

test('undoes accepted AI edits partially and redoes only the reverted operations', async () => {
  const schema = draft()
  schema.nodes.nd_01 = { ...schema.nodes.nd_01!, label: { en: 'One', tr: 'Bir' } }
  schema.nodes.nd_02 = { ...schema.nodes.nd_02!, label: { en: 'Two' } }
  const server = authority(schema)
  const conflicts: unknown[] = []
  const store = createBuilderStore({ schema, rev: 0, onHistoryConflict: conflict => conflicts.push(conflict) })
  const stop = store.connect(server.transport)
  try {
    expect(store.canUndo()).toBe(false)
    store.dispatch([label('nd_01', 'First'), label('nd_02', 'Second')], { source: 'ai', label: 'AI önerisi' })
    expect(store.canUndo()).toBe(false)
    await expect.poll(() => store.getSnapshot().rev).toBe(2)
    const first = server.submissions[0]!
    await remote(server, 'remote-label', [label('nd_01', 'Remote'), label('nd_01', 'First'),
      { kind: 'node.set', nodeId: 'nd_02', path: ['label', 'tr'], value: 'İki' }])
    await expect.poll(() => store.getSnapshot().rev).toBe(5)
    store.undo()
    expect(store.getSnapshot().pending[0]).toMatchObject({ label: 'Geri al: AI önerisi', mode: 'compensation', baseRev: 5 })
    await expect.poll(() => store.getSnapshot().rev).toBe(6)
    expect(store.getSnapshot().schema.nodes.nd_01?.label).toEqual({ en: 'First', tr: 'Bir' })
    expect(store.getSnapshot().schema.nodes.nd_02?.label).toEqual({ en: 'Two', tr: 'İki' })
    expect(conflicts).toEqual([{ direction: 'undo', txId: first.txId, skipped: [first.ops[0]?.opId], applied: 1 }])
    expect(store.canUndo()).toBe(false)
    expect(store.canRedo()).toBe(true)
    store.redo()
    await expect.poll(() => store.getSnapshot().rev).toBe(7)
    expect(store.getSnapshot().schema.nodes.nd_02?.label).toEqual({ en: 'Second', tr: 'İki' })
    expect(server.submissions.at(-1)).toMatchObject({ label: 'Yinele: AI önerisi', mode: 'compensation' })
    expect(store.canRedo()).toBe(false)
  } finally { stop() }
})

test('guards a queued undo against an unseen remote commit and lets the user retry on the new base', async () => {
  const schema = draft()
  const server = authority(schema)
  const rejected: BuilderRejection[] = []
  const store = createBuilderStore({ schema, rev: 0, onRejected: error => rejected.push(error) })
  let race = true
  const stop = store.connect({ ...server.transport,
    async submit(tx, signal) {
      if (tx.mode === 'compensation' && race) {
        race = false
        await remote(server, 'late-write', [label('nd_01', 'Remote')])
      }
      return server.transport.submit(tx, signal)
    },
  })
  try {
    store.dispatch([label('nd_01', 'Mine'), set(true)])
    await expect.poll(() => store.getSnapshot().rev).toBe(2)
    store.undo()
    await expect.poll(() => store.getSnapshot().rev).toBe(3)
    expect(server.schema().nodes.nd_01?.label?.en).toBe('Remote')
    expect(server.schema().print.showQr).toBe(true)
    expect(rejected).toEqual([expect.objectContaining({ code: 'revision_changed' })])
    expect(store.canUndo()).toBe(true)
    store.undo()
    await expect.poll(() => store.getSnapshot().rev).toBe(4)
    expect(server.schema().nodes.nd_01?.label?.en).toBe('Remote')
    expect(server.schema().print.showQr).toBe(false)
  } finally { stop() }
})

test('requires a clean local queue and a current server revision for confirmed edits', async () => {
  const schema = draft()
  const server = authority(schema)
  const rejected: BuilderRejection[] = []
  const store = createBuilderStore({ schema, rev: 0, onRejected: error => rejected.push(error) })
  store.dispatch([label('nd_01', 'Confirmed block')], { mode: 'exact' })
  store.dispatch([set(true)], { mode: 'exact' })
  expect(store.getSnapshot().pending).toMatchObject([{ baseRev: 0, mode: 'exact' }])
  expect(rejected.map(error => error.code)).toEqual(['revision_changed'])
  await remote(server, 'separate-edit', [label('nd_02', 'Other editor')])
  const stop = store.connect(server.transport)
  try {
    await expect.poll(() => store.getSnapshot().rev).toBe(1)
    expect(store.getSnapshot().schema).toEqual(server.schema())
    expect(store.getSnapshot().pending).toEqual([])
    expect(rejected.map(error => error.code)).toEqual(['revision_changed', 'revision_changed'])
    store.dispatch([label('nd_01', 'Confirmed block')], { mode: 'exact' })
    await expect.poll(() => store.getSnapshot().rev).toBe(2)
    expect(server.submissions.at(-1)).toMatchObject({ baseRev: 1, mode: 'exact' })
    expect(server.schema().nodes.nd_01?.label?.en).toBe('Confirmed block')
    expect(store.canUndo()).toBe(true)
    store.undo()
    await expect.poll(() => store.getSnapshot().rev).toBe(3)
    expect(server.schema().nodes.nd_01?.label?.en).toBeUndefined()
    expect(server.schema().nodes.nd_02?.label?.en).toBe('Other editor')
  } finally { stop() }
})

test('restores a deletion next to surviving siblings and retains remote work inside a locally inserted subtree', async () => {
  const schema = draft()
  const server = authority(schema)
  const conflicts: unknown[] = []
  const store = createBuilderStore({ schema, rev: 0, onHistoryConflict: conflict => conflicts.push(conflict) })
  const stop = store.connect(server.transport)
  try {
    store.dispatch([remove])
    await expect.poll(() => store.getSnapshot().rev).toBe(1)
    await remote(server, 'neighbor', [{ kind: 'node.move', nodeId: 'nd_06', parent: { page: 'pg_01' }, index: 0 }])
    await expect.poll(() => store.getSnapshot().rev).toBe(2)
    store.undo()
    await expect.poll(() => store.getSnapshot().rev).toBe(3)
    expect(server.schema().pages[0]?.children).toEqual(['nd_06', 'nd_01', 'nd_02', 'nd_03'])
    const container = schema.nodes.nd_05!
    store.dispatch([{ kind: 'node.insert', node: { ...container, id: 'nd_07' }, descendants: [], parent: { page: 'pg_02' }, index: 0 }])
    await expect.poll(() => store.getSnapshot().rev).toBe(4)
    expect(store.canRedo()).toBe(false)
    await remote(server, 'container-member', [{ kind: 'node.move', nodeId: 'nd_06', parent: { node: 'nd_07' }, index: 0 }])
    await expect.poll(() => store.getSnapshot().rev).toBe(5)
    store.undo()
    expect(store.canUndo()).toBe(false)
    expect(conflicts).toEqual([expect.objectContaining({ direction: 'undo', applied: 0, skipped: [expect.any(String)] })])
    expect(server.schema().nodes.nd_07).toMatchObject({ children: ['nd_06'] })
  } finally { stop() }
})

test('uses the authoritative value when creating undo and queues compensation while disconnected', async () => {
  const schema = draft()
  const server = authority(schema)
  const store = createBuilderStore({ schema, rev: 0 })
  const stop = store.connect({ ...server.transport, submit(tx, signal) {
    return server.transport.submit({ ...tx, ops: tx.ops.map(item => ({ ...item, op: label('nd_01', 'Authoritative') })) }, signal)
  } })
  store.dispatch([label('nd_02', 'Local')])
  await expect.poll(() => store.getSnapshot().rev).toBe(1)
  stop()
  expect(store.getSnapshot().schema.nodes.nd_01?.label).toEqual({ en: 'Authoritative' })
  store.undo()
  expect(store.getSnapshot().schema.nodes.nd_01?.label).toBeUndefined()
  expect(store.getSnapshot().pending[0]?.ops).toEqual([expect.objectContaining({ op: { kind: 'node.unset', nodeId: 'nd_01', path: ['label'] } })])
  const close = store.connect(server.transport)
  try {
    await expect.poll(() => store.getSnapshot().rev).toBe(2)
    store.redo()
    await expect.poll(() => store.getSnapshot().rev).toBe(3)
    expect(server.schema().nodes.nd_02?.label).toBeUndefined()
    expect(server.schema().nodes.nd_01?.label).toEqual({ en: 'Authoritative' })
  } finally { close() }
})

test('reprojects variables and page moves and keeps a remote edit when redo targets the same field', async () => {
  const schema = { ...draft(), variables: [{ name: 'first', value: '1' }, { name: 'second', value: '2' }] }
  const server = authority(schema)
  const store = createBuilderStore({ schema, rev: 0 })
  const stop = store.connect(server.transport)
  try {
    store.dispatch([{ kind: 'page.move', pageId: 'pg_01', index: 1 }, { kind: 'variable.delete', name: 'first' },
      { kind: 'variable.upsert', variable: { name: 'second', value: '3' } }, label('nd_01', 'Mine')])
    await expect.poll(() => store.getSnapshot().rev).toBe(4)
    await remote(server, 'more-records', [{ kind: 'page.insert', index: 0, page: { id: 'pg_03', children: [] } },
      { kind: 'variable.upsert', index: 0, variable: { name: 'third', value: '4' } }])
    await expect.poll(() => store.getSnapshot().rev).toBe(6)
    store.undo()
    await expect.poll(() => store.getSnapshot().rev).toBe(10)
    expect(server.schema().pages.map(page => page.id)).toEqual(['pg_03', 'pg_01', 'pg_02'])
    expect(server.schema().variables).toEqual([{ name: 'third', value: '4' }, ...schema.variables])
    await remote(server, 'new-label', [label('nd_01', 'After undo')])
    await expect.poll(() => store.getSnapshot().rev).toBe(11)
    store.redo()
    await expect.poll(() => store.getSnapshot().rev).toBe(14)
    expect(server.schema().nodes.nd_01?.label?.en).toBe('After undo')
    expect(server.schema().pages.map(page => page.id)).toEqual(['pg_03', 'pg_02', 'pg_01'])
    expect(server.schema().variables).toEqual([{ name: 'third', value: '4' }, { name: 'second', value: '3' }])
  } finally { stop() }
})

test('clears confirmed commands after loading a snapshot beyond an unavailable history gap', async () => {
  const schema = draft()
  const server = authority(schema)
  const store = createBuilderStore({ schema, rev: 0 })
  const stop = store.connect(server.transport)
  store.dispatch([set(true)])
  await expect.poll(() => store.canUndo()).toBe(true)
  stop()
  const close = store.connect({
    async getOps() { return Err({ code: 'resync_required' }) },
    async getDraft() { return Ok({ schema: server.schema(), rev: 1002 }) },
    submit: server.transport.submit,
  })
  try {
    await expect.poll(() => store.getSnapshot().rev).toBe(1002)
    expect(store.canUndo()).toBe(false)
    expect(store.canRedo()).toBe(false)
  } finally { close() }
})
