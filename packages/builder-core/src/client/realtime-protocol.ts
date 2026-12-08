import { Err, Ok, v } from '@oxog/vld'
import { commentIdSchema } from './comment-protocol.js'
import type { Result } from '@oxog/vld'
import { nodeIdSchema, notificationNoticeSchema, pageIdSchema, responseNoticeSchema, watchNotificationsSchema, watchResponsesSchema } from '@wrongform/schema'
import {
  draftIdentifierSchema, draftReceiptSchema, draftRequestSchema, formIdSchema, revisionedDraftOpSchema, revisionSchema,
} from './draft-protocol.js'
import type { DraftReceipt } from './draft-protocol.js'

export const MAX_REALTIME_MESSAGE_BYTES = 1_048_576
export const MAX_PRESENCE_MEMBERS = 256
export const MAX_PRESENCE_SELECTION = 64
const MAX_HISTORY_ROWS = 1_000

const presence = v.strictObject({
  selection: v.array(nodeIdSchema).max(MAX_PRESENCE_SELECTION),
  view: v.enum(['design', 'logic', 'preview']),
  pageId: pageIdSchema.exactOptional(),
})
export const presenceMemberSchema = presence.extend({
  connectionId: v.string().regex(/^wsc_[0-9A-HJKMNP-TV-Z]{26}$/u),
  userId: v.string().regex(/^usr_[0-9A-HJKMNP-TV-Z]{26}$/u),
  displayName: v.string().min(1).max(200),
})
export type PresenceMember = v.infer<typeof presenceMemberSchema>

const clientMessages = v.discriminatedUnion('t', [
  v.strictObject({ t: v.literal('join'), formId: formIdSchema, sinceRev: revisionSchema }),
  draftRequestSchema.extend({ t: v.literal('tx'), formId: formIdSchema }),
  presence.extend({ t: v.literal('presence'), formId: formIdSchema }),
  v.strictObject({ t: v.literal('leave'), formId: formIdSchema }),
  watchResponsesSchema,
  watchNotificationsSchema,
  v.strictObject({ t: v.literal('ping') }),
])
export type RealtimeClientMessage = v.infer<typeof clientMessages>
export const realtimeClientMessageSchema: v.Schema<RealtimeClientMessage, unknown, unknown> = clientMessages.refine(message =>
  message.t !== 'tx' || new Set(message.tx.ops.map(({ opId }) => opId)).size === message.tx.ops.length,
'Operation IDs must be unique within a transaction.')

const history = v.array(revisionedDraftOpSchema).max(MAX_HISTORY_ROWS)
const members = v.array(presenceMemberSchema).max(MAX_PRESENCE_MEMBERS)
const errorCode = v.string().max(128).regex(/^[a-z][a-z0-9_.-]*$/u)
const serverMessages = v.discriminatedUnion('t', [
  v.strictObject({ t: v.literal('joined'), formId: formIdSchema, rev: revisionSchema, missed: history, members }),
  v.strictObject({ t: v.literal('ops'), formId: formIdSchema, rev: revisionSchema, items: history.min(1) }),
  v.strictObject({ t: v.literal('ack'), formId: formIdSchema, txId: draftIdentifierSchema, receipt: draftReceiptSchema }),
  v.strictObject({ t: v.literal('reject'), formId: formIdSchema, txId: draftIdentifierSchema, code: errorCode }),
  v.strictObject({ t: v.literal('presence'), formId: formIdSchema, members }),
  v.strictObject({ t: v.literal('comment'), formId: formIdSchema, commentId: commentIdSchema }),
  responseNoticeSchema,
  notificationNoticeSchema,
  v.strictObject({ t: v.literal('resync'), formId: formIdSchema }),
  v.strictObject({ t: v.literal('error'), code: errorCode, formId: formIdSchema.exactOptional() }),
  v.strictObject({ t: v.literal('pong') }),
])
export type RealtimeServerMessage = v.infer<typeof serverMessages>

function continuous(rev: number, rows: readonly { readonly rev: number }[]): boolean {
  return rev >= rows.length && rows.every((row, index) => row.rev === rev - rows.length + index + 1)
}

function consistentReceipt(txId: string, receipt: DraftReceipt): boolean {
  const { applied, rejected, rev, transformed } = receipt
  if (applied.length > 128 || rejected.length > 128 || (applied.length && rejected.length)) return false
  if (!continuous(rev, applied) || applied.some(row => row.txId !== txId)) return false
  const ids = new Set(applied.map(row => row.opId))
  return ids.size === applied.length && transformed.every(opId => ids.delete(opId))
    && new Set(rejected.map(row => row.opId)).size === rejected.length
}

export const realtimeServerMessageSchema: v.Schema<RealtimeServerMessage, unknown, unknown> = serverMessages.refine(message => {
  switch (message.t) {
    case 'joined': return continuous(message.rev, message.missed)
    case 'ops': return continuous(message.rev, message.items)
    case 'ack': return consistentReceipt(message.txId, message.receipt)
    default: return true
  }
}, 'Expected a continuous history or a consistent transaction receipt.')

export interface RealtimeFrameError {
  readonly code: 'invalid_message' | 'message_too_large'
}

function fits(frame: string): boolean {
  return frame.length <= MAX_REALTIME_MESSAGE_BYTES && new TextEncoder().encode(frame).length <= MAX_REALTIME_MESSAGE_BYTES
}

function parseFrame<T>(raw: unknown, schema: v.Schema<T, unknown, unknown>): Result<T, RealtimeFrameError> {
  if (typeof raw !== 'string') return Err({ code: 'invalid_message' })
  if (!fits(raw)) return Err({ code: 'message_too_large' })
  try {
    const value: unknown = JSON.parse(raw)
    const parsed = schema.safeParse(value)
    return parsed.success ? Ok(parsed.data) : Err({ code: 'invalid_message' })
  } catch {
    return Err({ code: 'invalid_message' })
  }
}

export function parseRealtimeClientFrame(raw: unknown): Result<RealtimeClientMessage, RealtimeFrameError> {
  return parseFrame(raw, realtimeClientMessageSchema)
}

export function parseRealtimeServerFrame(raw: unknown): Result<RealtimeServerMessage, RealtimeFrameError> {
  return parseFrame(raw, realtimeServerMessageSchema)
}

export function encodeRealtimeFrame(message: RealtimeClientMessage | RealtimeServerMessage): Result<string, RealtimeFrameError> {
  try {
    const frame = JSON.stringify(message)
    return fits(frame) ? Ok(frame) : Err({ code: 'message_too_large' })
  } catch {
    return Err({ code: 'invalid_message' })
  }
}
