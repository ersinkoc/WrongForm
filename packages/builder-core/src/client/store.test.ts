import { Err, Ok } from '@oxog/vld'
import { expect, test } from 'vitest'
import { apply, createBuilderStore, transformTx } from '../index.js'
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
