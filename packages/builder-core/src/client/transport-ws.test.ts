import { Ok } from '@oxog/vld'
import { emptySchema } from '@wrongform/schema'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { RevisionedOp } from '../ops/transform.js'
import { draftRequestSchema } from './draft-protocol.js'
import type { RealtimeClientMessage, RealtimeServerMessage } from './realtime-protocol.js'
import { createWebSocketBuilderTransport } from './transport-ws.js'

const formId = 'frm_00000000000000000000000001'
const tenantId = 'tnt_00000000000000000000000001'

function item(rev: number): RevisionedOp {
  return { rev, txId: `tx-${rev}`, opId: `op-${rev}`, op: { kind: 'form.set', path: ['print', 'showQr'], value: true } }
}

class LocalSocket {
  readonly frames: RealtimeClientMessage[] = []
  readyState: WebSocket['readyState'] = 0
  onopen: (() => void) | null = null
  onclose: (() => void) | null = null
  onerror: (() => void) | null = null
  onmessage: ((event: MessageEvent) => void) | null = null

  open() { this.readyState = 1; this.onopen?.() }
  close() { this.readyState = 3; this.onclose?.() }
  send(data: string) { this.frames.push(JSON.parse(data) as RealtimeClientMessage) }
  deliver(message: RealtimeServerMessage) { this.onmessage?.(new MessageEvent('message', { data: JSON.stringify(message) })) }
}

function fixture() {
  const sockets: LocalSocket[] = []
  const draft = { schema: emptySchema('en'), rev: 9 }
  const fetch = vi.fn<typeof globalThis.fetch>(async (url, init) => {
    const request = new URL(String(url), 'https://example.test')
    if (request.pathname.endsWith('/draft')) return Response.json(draft)
    if (init?.method === 'POST') {
      const { baseRev, tx } = draftRequestSchema.parse(JSON.parse(String(init.body)))
      const applied = tx.ops.map((op, index) => ({ ...op, rev: baseRev + index + 1, txId: tx.txId }))
      return Response.json({ rev: baseRev + applied.length, applied, rejected: [], transformed: [] })
    }
    const rev = Number(request.searchParams.get('sinceRev'))
    return Response.json({ rev, items: [] })
  })
  const transport = createWebSocketBuilderTransport({ tenantId, formId, fetch, createSocket() {
    const socket = new LocalSocket()
    sockets.push(socket)
    return socket
  } })
  const notify = vi.fn()
  const stop = transport.subscribe?.(notify) ?? expect.unreachable('Transport must provide change notifications')
  const signal = new AbortController().signal
  const connection = (index = 0) => sockets[index] ?? expect.unreachable(`Socket ${index} was not opened`)
  return { transport, fetch, notify, stop, signal, connection, sockets, draft }
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

test('joins from the requested revision and reads continuous socket history without polling HTTP', async () => {
  const { transport, fetch, notify, stop, signal, connection } = fixture()
  await expect(transport.getOps(2, signal)).resolves.toEqual(Ok({ rev: 2, items: [] }))
  const socket = connection()
  socket.open()
  expect(socket.frames).toEqual([{ t: 'join', formId, sinceRev: 2 }])
  socket.deliver({ t: 'joined', formId, rev: 3, missed: [item(3)], members: [] })
  expect(notify).toHaveBeenCalledTimes(1)
  socket.deliver({ t: 'ops', formId, rev: 4, items: [item(4)] })
  await expect(transport.getOps(2, signal)).resolves.toEqual(Ok({ rev: 4, items: [item(3), item(4)] }))
  await expect(transport.getOps(4, signal)).resolves.toEqual(Ok({ rev: 4, items: [] }))
  expect(fetch).toHaveBeenCalledTimes(1)
  vi.advanceTimersByTime(25_000)
  expect(notify).toHaveBeenCalledTimes(2)
  expect(socket.frames.at(-1)).toEqual({ t: 'ping' })
  socket.deliver({ t: 'pong' })
  vi.advanceTimersByTime(5_000)
  expect(socket.readyState).toBe(1)
  stop()
  expect(socket.frames.at(-1)).toEqual({ t: 'leave', formId })
  expect(socket.readyState).toBe(3)
  expect(vi.getTimerCount()).toBe(0)
})

test('polls through an outage, retries the socket and resumes from the latest store revision', async () => {
  const { transport, fetch, notify, stop, signal, connection } = fixture()
  await transport.getOps(2, signal)
  connection().open()
  connection().deliver({ t: 'joined', formId, rev: 3, missed: [item(3)], members: [] })
  await transport.getOps(3, signal)
  connection().close()
  expect(notify).toHaveBeenCalledTimes(2)
  await expect(transport.getOps(5, signal)).resolves.toEqual(Ok({ rev: 5, items: [] }))
  expect(fetch).toHaveBeenCalledTimes(2)
  vi.advanceTimersByTime(1_000)
  connection(1).open()
  expect(connection(1).frames).toEqual([{ t: 'join', formId, sinceRev: 5 }])
  vi.advanceTimersByTime(4_000)
  expect(notify).toHaveBeenCalledTimes(3)
  connection(1).deliver({ t: 'joined', formId, rev: 6, missed: [item(6)], members: [] })
  await expect(transport.getOps(5, signal)).resolves.toEqual(Ok({ rev: 6, items: [item(6)] }))
  expect(fetch).toHaveBeenCalledTimes(2)
  stop()
})

test('uses the HTTP snapshot on resync and starts a fresh socket from the recovered revision', async () => {
  const { transport, fetch, stop, signal, connection, sockets, draft } = fixture()
  await transport.getOps(3, signal)
  connection().open()
  connection().deliver({ t: 'resync', formId })
  expect(connection().readyState).toBe(3)
  await expect(transport.getOps(3, signal)).resolves.toEqual({ success: false, error: { code: 'resync_required' } })
  expect(fetch).toHaveBeenCalledTimes(1)
  vi.advanceTimersByTime(10_000)
  expect(sockets).toHaveLength(1)
  await expect(transport.getDraft(signal)).resolves.toEqual(Ok(draft))
  connection(1).open()
  expect(connection(1).frames).toEqual([{ t: 'join', formId, sinceRev: 9 }])
  stop()
})

const operation = item(3)
const transaction = {
  baseRev: 2, txId: operation.txId, source: 'user' as const, ops: [{ opId: operation.opId, op: operation.op }],
}
const receipt = { rev: 3, applied: [operation], rejected: [], transformed: [] }

test('reads WebSocket receipts and preserves a rejected transaction result without an HTTP retry', async () => {
  const { transport, fetch, stop, signal, connection } = fixture()
  await transport.getOps(2, signal)
  const socket = connection()
  socket.open()
  socket.deliver({ t: 'joined', formId, rev: 2, missed: [], members: [] })
  const saved = transport.submit(transaction, signal)
  const { baseRev, ...tx } = transaction
  expect(socket.frames.at(-1)).toEqual({ t: 'tx', formId, baseRev, tx })
  socket.deliver({ t: 'ack', formId, txId: tx.txId, receipt })
  await expect(saved).resolves.toEqual(Ok(receipt))
  await expect(transport.getOps(2, signal)).resolves.toEqual(Ok({ rev: 3, items: [operation] }))
  const denied = transport.submit({ ...transaction, txId: 'denied-tx' }, signal)
  socket.deliver({ t: 'reject', formId, txId: 'denied-tx', code: 'auth.forbidden' })
  await expect(denied).resolves.toEqual({ success: false, error: { code: 'request_failed', status: 403, apiCode: 'auth.forbidden' } })
  expect(fetch).toHaveBeenCalledTimes(1)
  stop()
})

test('retries an unanswered transaction with the same body and stops retries after cancellation', async () => {
  const { transport, fetch, stop, signal, connection } = fixture()
  await transport.getOps(2, signal)
  const socket = connection()
  socket.open()
  socket.deliver({ t: 'joined', formId, rev: 2, missed: [], members: [] })
  const controller = new AbortController()
  const cancelled = transport.submit({ ...transaction, txId: 'cancelled-tx' }, controller.signal)
  controller.abort()
  await expect(cancelled).resolves.toEqual({ success: false, error: { code: 'offline' } })
  expect(fetch).toHaveBeenCalledTimes(1)

  const waiting = transport.submit(transaction, signal)
  const frame = socket.frames.at(-1)
  expect(frame?.t).toBe('tx')
  vi.advanceTimersByTime(5_000)
  await expect(waiting).resolves.toEqual(Ok(receipt))
  expect(socket.readyState).toBe(3)
  const [, request] = fetch.mock.lastCall ?? []
  const { baseRev, ...tx } = transaction
  expect(request).toMatchObject({ method: 'POST', body: JSON.stringify({ baseRev, tx }) })
  expect(fetch).toHaveBeenCalledTimes(2)
  stop()
  expect(vi.getTimerCount()).toBe(0)
})

test('coalesces presence updates, clears departed members and replays the latest local selection on rejoin', async () => {
  const { transport, stop, signal, connection } = fixture()
  const notify = vi.fn()
  const unsubscribe = transport.subscribePresence(notify)
  const member = {
    connectionId: 'wsc_00000000000000000000000001', userId: 'usr_00000000000000000000000001',
    displayName: 'Editor', selection: [], view: 'design' as const,
  }
  transport.setPresence({ selection: ['nd_01'], view: 'design' })
  await transport.getOps(2, signal)
  const socket = connection()
  socket.open()
  socket.deliver({ t: 'joined', formId, rev: 2, missed: [], members: [member] })
  expect(transport.getPresence()).toEqual([member])
  expect(socket.frames.at(-1)).toEqual({ t: 'presence', formId, selection: ['nd_01'], view: 'design' })
  transport.setPresence({ selection: ['nd_02'], view: 'logic' })
  transport.setPresence({ selection: ['nd_03'], view: 'preview' })
  vi.advanceTimersByTime(100)
  expect(socket.frames.filter(frame => frame.t === 'presence')).toEqual([
    { t: 'presence', formId, selection: ['nd_01'], view: 'design' },
    { t: 'presence', formId, selection: ['nd_03'], view: 'preview' },
  ])
  const updated = { ...member, view: 'logic' as const }
  socket.deliver({ t: 'presence', formId, members: [updated] })
  expect(transport.getPresence()).toEqual([updated])
  socket.close()
  expect(transport.getPresence()).toEqual([])
  expect(notify).toHaveBeenCalledTimes(3)
  vi.advanceTimersByTime(1_000)
  const resumed = connection(1)
  resumed.open()
  resumed.deliver({ t: 'joined', formId, rev: 2, missed: [], members: [member] })
  expect(resumed.frames.at(-1)).toEqual({ t: 'presence', formId, selection: ['nd_03'], view: 'preview' })
  unsubscribe()
  stop()
})

test('refreshes comments on join and matching updates without changing the draft revision', async () => {
  const { transport, stop, signal, connection, notify } = fixture()
  const refresh = vi.fn()
  const unsubscribe = transport.subscribeComments(refresh)
  const comment = { t: 'comment', formId, commentId: 'cmt_00000000000000000000000001' } as const
  await transport.getOps(2, signal)
  const socket = connection()
  socket.open()
  socket.deliver(comment)
  expect(refresh).not.toHaveBeenCalled()
  socket.deliver({ t: 'joined', formId, rev: 2, missed: [], members: [] })
  expect(refresh).toHaveBeenCalledTimes(1)
  socket.deliver({ ...comment, formId: 'frm_00000000000000000000000002' })
  expect(refresh).toHaveBeenCalledTimes(1)
  socket.deliver(comment)
  expect(refresh).toHaveBeenCalledTimes(2)
  expect(notify).toHaveBeenCalledTimes(1)
  await expect(transport.getOps(2, signal)).resolves.toEqual(Ok({ rev: 2, items: [] }))
  unsubscribe()
  socket.deliver(comment)
  expect(refresh).toHaveBeenCalledTimes(2)
  stop()
})
