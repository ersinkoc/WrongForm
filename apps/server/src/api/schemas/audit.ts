import { v } from '@oxog/vld'
import { eventTypeSchema } from '@wrongform/kernel'

const bounded = v.string().min(1).max(160).refine(value => !value.includes('\0'), 'Expected text without NUL.')
const actorType = v.enum(['user', 'respondent', 'apiKey', 'system', 'plugin'])
const timestamp = v.iso.datetime({ offset: true }).refine(value => Number.isFinite(Date.parse(value)), 'Expected a valid timestamp.')
const filterTime = timestamp.refine(value => !value.startsWith('0000-') && /:[0-9]{2}(?:\.[0-9]{1,3})?(?:Z|[+-](?:0[0-9]|1[0-5]):[0-5][0-9])$/u.test(value),
  'Expected a timestamp with up to millisecond precision and a valid database time zone offset.')
const eventType = eventTypeSchema.max(128)

export const auditSequence = v.string().refine(value => /^[1-9][0-9]{0,18}$/u.test(value) &&
  (value.length < 19 || value <= '9223372036854775807'), 'Expected a positive public sequence number.')
export const auditFilterQuery = v.string().min(1).max(4_096)
export const auditFilterSchema = v.strictObject({
  actor: v.strictObject({ type: actorType.exactOptional(), id: bounded.exactOptional() }).exactOptional(),
  action: eventType.exactOptional(), from: filterTime.exactOptional(), to: filterTime.exactOptional(),
  subject: v.strictObject({ type: bounded.exactOptional(), id: bounded.exactOptional() }).exactOptional(),
}).refine(({ from, to }) => from === undefined || to === undefined || Date.parse(from) <= Date.parse(to), 'Expected an ordered time range.')

export const auditEntrySchema = v.strictObject({
  id: v.string().regex(/^aud_[0-9A-HJKMNP-TV-Z]{26}$/u), seq: auditSequence, occurredAt: timestamp,
  actor: v.strictObject({ type: actorType, id: v.string().nullable() }), action: eventType,
  subject: v.strictObject({ type: v.string(), id: v.string().nullable() }), data: v.record(v.json()),
  sourceEventId: v.string().regex(/^evt_[0-9A-HJKMNP-TV-Z]{26}$/u).nullable(),
})
export const auditPageSchema = v.strictObject({ items: v.array(auditEntrySchema), nextCursor: v.string().nullable() })

export const auditVerificationSchema = v.strictObject({
  from: auditSequence.nullable(), to: auditSequence.nullable(), firstBrokenSeq: auditSequence.nullable(),
})
