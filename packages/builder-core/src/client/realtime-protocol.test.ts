import { Ok } from '@oxog/vld'
import { expect, test } from 'vitest'
import {
  draftReceiptSchema, draftRequestSchema, encodeRealtimeFrame, MAX_REALTIME_MESSAGE_BYTES,
  parseRealtimeClientFrame, parseRealtimeServerFrame,
} from '../index.js'
import type { RealtimeClientMessage, RealtimeServerMessage } from '../index.js'

const formId = 'frm_00000000000000000000000001'
const entry = { opId: 'op-first', op: { kind: 'node.set', nodeId: 'nd_01', path: ['label', 'en'], value: 'Email' } } as const
const row = { ...entry, txId: 'tx-first', rev: 7 }
const tx = { txId: 'tx-first', source: 'user', mode: 'compensation', ops: [entry] } as const
const member = { connectionId: 'wsc_00000000000000000000000001', userId: 'usr_00000000000000000000000001',
  displayName: 'Çağla', selection: ['nd_01'], view: 'design', pageId: 'pg_01' } as const

test('shares the HTTP draft input and accepts each client message', () => {
  const request = draftRequestSchema.parse({ baseRev: 6, tx })
  const messages: RealtimeClientMessage[] = [
    { t: 'join', formId, sinceRev: 6 },
    { t: 'tx', formId, ...request },
    { t: 'presence', formId, selection: ['nd_01'], view: 'preview', pageId: 'pg_01' },
    { t: 'leave', formId },
    { t: 'watchResponses', formId },
    { t: 'watchNotifications' },
    { t: 'ping' },
  ]
  for (const message of messages) {
    const encoded = encodeRealtimeFrame(message)
    expect(encoded.success).toBe(true)
    if (encoded.success) expect(parseRealtimeClientFrame(encoded.data)).toEqual(Ok(message))
  }
})

test('round-trips history, presence and authoritative receipts including rejection without a revision change', () => {
  const receipt = draftReceiptSchema.parse({ rev: 7, applied: [row], transformed: ['op-first'], rejected: [] })
  const rejected = draftReceiptSchema.parse({ rev: 7, applied: [], transformed: [],
    rejected: [{ opId: 'op-first', code: 'revision_changed', path: ['nodes', 'nd_01', 'label'] }],
  })
  const messages: RealtimeServerMessage[] = [
    { t: 'joined', formId, rev: 0, missed: [], members: [] },
    { t: 'joined', formId, rev: 7, missed: receipt.applied, members: [{ ...member, selection: [...member.selection] }] },
    { t: 'ops', formId, rev: 7, items: receipt.applied },
    { t: 'ack', formId, txId: 'tx-first', receipt },
    { t: 'ack', formId, txId: 'tx-first', receipt: rejected },
    { t: 'ack', formId, txId: 'tx-first', receipt: { ...rejected, rejected: [] } },
    { t: 'reject', formId, txId: 'tx-first', code: 'auth.forbidden' },
    { t: 'presence', formId, members: [] },
    { t: 'comment', formId, commentId: 'cmt_00000000000000000000000001' },
    { t: 'responsesChanged', formId, latestNumber: 12 },
    { t: 'notificationsChanged' },
    { t: 'resync', formId },
    { t: 'error', code: 'validation.failed' },
    { t: 'pong' },
  ]
  for (const message of messages) {
    const encoded = encodeRealtimeFrame(message)
    expect(encoded.success).toBe(true)
    if (encoded.success) expect(parseRealtimeServerFrame(encoded.data)).toEqual(Ok(message))
  }
})

test('rejects invalid client frames, extra claims and duplicate operation identities', () => {
  const invalid = { success: false, error: { code: 'invalid_message' } }
  for (const raw of [new Uint8Array([0]), '{', 'null', '[]',
    JSON.stringify({ t: 'join', formId, sinceRev: -1 }), JSON.stringify({ t: 'join', formId, sinceRev: 2 ** 53 }),
    JSON.stringify({ t: 'join', formId: 'frm_fake', sinceRev: 0 }),
    JSON.stringify({ t: 'tx', formId, baseRev: 6, tx: { ...tx, ops: [entry, entry] } }),
    JSON.stringify({ t: 'tx', formId, baseRev: 6, tx: { ...tx, source: 'system' } }),
    JSON.stringify({ t: 'tx', formId, baseRev: 6, tx: { ...tx, ops: Array.from({ length: 129 }, (_, index) => ({ ...entry, opId: `op-${index}` })) } }),
    JSON.stringify({ t: 'presence', formId, userId: member.userId, selection: [], view: 'design' }),
    JSON.stringify({ t: 'presence', formId, selection: ['pg_01'], view: 'design' }),
    JSON.stringify({ t: 'pong' }),
  ]) expect(parseRealtimeClientFrame(raw)).toEqual(invalid)
})

test('rejects revision gaps, wrong transaction echoes and contradictory receipts', () => {
  const next = { ...row, opId: 'op-second', rev: 8 }
  const receipt = { rev: 8, applied: [row, next], transformed: [], rejected: [] }
  for (const message of [
    { t: 'joined', formId, rev: 8, missed: [row], members: [] },
    { t: 'ops', formId, rev: 9, items: [row, { ...next, rev: 9 }] },
    { t: 'ops', formId, rev: 8, items: [] },
    { t: 'ops', formId, rev: 7, items: [next, row] },
    { t: 'ack', formId, txId: 'tx-other', receipt },
    { t: 'ack', formId, txId: 'tx-first', receipt: { ...receipt, rejected: [{ opId: 'op-second', code: 'invalid_op' }] } },
    { t: 'ack', formId, txId: 'tx-first', receipt: { ...receipt, transformed: ['op-other'] } },
    { t: 'presence', formId, members: [{ ...member, connectionId: 'ses_00000000000000000000000001' }] },
    { t: 'responsesChanged', formId, latestNumber: -1 },
    { t: 'responsesChanged', formId, latestNumber: 2 ** 53 },
    { t: 'ping' },
  ]) expect(parseRealtimeServerFrame(JSON.stringify(message))).toEqual({ success: false, error: { code: 'invalid_message' } })
})

test('enforces the frame limit in UTF-8 bytes for both reading and writing', () => {
  const message = JSON.stringify({ t: 'presence', formId, members: [member] })
  const exact = message.padEnd(MAX_REALTIME_MESSAGE_BYTES - 2)
  expect(new TextEncoder().encode(exact)).toHaveLength(MAX_REALTIME_MESSAGE_BYTES)
  expect(parseRealtimeServerFrame(exact).success).toBe(true)
  const tooLarge = { success: false, error: { code: 'message_too_large' } }
  expect(parseRealtimeServerFrame(`${exact} `)).toEqual(tooLarge)
  expect(parseRealtimeClientFrame(' '.repeat(MAX_REALTIME_MESSAGE_BYTES + 1))).toEqual(tooLarge)
  const request = draftRequestSchema.parse({ baseRev: 6, tx: { ...tx,
    ops: [{ ...entry, op: { ...entry.op, value: '界'.repeat(MAX_REALTIME_MESSAGE_BYTES / 2) } }],
  } })
  expect(encodeRealtimeFrame({ t: 'tx', formId, ...request })).toEqual(tooLarge)
})

test('bounds history to the server catch-up window and rejects unserializable outgoing values', () => {
  const rows = Array.from({ length: 1_001 }, (_, index) => ({ ...row, opId: `op-${index}`, rev: index + 1 }))
  const frame = (items: typeof rows) => JSON.stringify({ t: 'ops', formId, rev: items.length, items })
  expect(parseRealtimeServerFrame(frame(rows.slice(0, 1_000))).success).toBe(true)
  expect(parseRealtimeServerFrame(frame(rows))).toEqual({ success: false, error: { code: 'invalid_message' } })

  const value: Record<string, unknown> = {}
  value.self = value
  const message: RealtimeClientMessage = { t: 'tx', formId, baseRev: 6, tx: {
    txId: tx.txId, source: 'user', ops: [{ ...entry, op: { ...entry.op, path: ['label', 'en'], value } }],
  } }
  expect(encodeRealtimeFrame(message)).toEqual({ success: false, error: { code: 'invalid_message' } })
})
