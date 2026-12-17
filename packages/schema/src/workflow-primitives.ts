import { v } from '@oxog/vld'

export const workflowStepIdSchema = v.string().regex(/^st_[A-Za-z0-9_]{1,64}$/u)
export const workflowIdSchema = v.string().regex(/^wfl_[0-9A-HJKMNP-TV-Z]{26}$/u)

const durationPattern = /^P(?:(\d+)W|(?:(\d+)D)?(?:T(?=\d)(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)(?:\.(\d{1,3}))?S)?)?)$/

export function durationMilliseconds(duration: string): number {
  const match = durationPattern.exec(duration)
  if (!match || match[0] !== duration || duration === 'P') throw new RangeError('workflow.invalid_duration')
  const [, weeks = '0', days = '0', hours = '0', minutes = '0', seconds = '0', fraction = ''] = match
  const milliseconds = (Number(weeks) * 7 + Number(days)) * 86_400_000 + Number(hours) * 3_600_000 +
    Number(minutes) * 60_000 + Number(seconds) * 1_000 + Number(fraction.padEnd(3, '0'))
  if (!Number.isSafeInteger(milliseconds)) throw new RangeError('workflow.invalid_duration')
  return milliseconds
}

export const workflowDurationSchema = v.string().refine(value => {
  try {
    durationMilliseconds(value)
    return true
  } catch {
    return false
  }
}, 'Enter an ISO duration.')

export const workflowAssigneeSchema = v.union([
  v.strictObject({ kind: v.literal('user'), userId: v.string().min(1) }),
  v.strictObject({ kind: v.literal('role'), roleKey: v.string().min(1), mode: v.enum(['shared', 'each']) }),
  v.strictObject({ kind: v.literal('expr'), expr: v.string().min(1) }),
  v.strictObject({ kind: v.literal('dataset'), datasetKey: v.string().min(1), keyExpr: v.string().min(1), column: v.string().min(1) }),
  v.strictObject({ kind: v.literal('email'), email: v.email() }),
  v.strictObject({ kind: v.literal('submitter') }),
])

const wallTime = v.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/u).length(5)
const businessHours = v.strictObject({
  timezone: v.string().min(1), days: v.array(v.number().int().min(1).max(7)).min(1),
  from: wallTime, to: wallTime, holidaysDatasetKey: v.string().min(1).exactOptional(),
}).refine(calendar => {
  if (calendar.from >= calendar.to) return false
  try {
    new Intl.DateTimeFormat('en', { timeZone: calendar.timezone })
    return true
  } catch {
    return false
  }
}, 'Enter a valid time zone and working interval.')

export const workflowSlaSchema = v.strictObject({
  dueIn: workflowDurationSchema,
  businessHours: businessHours.exactOptional(),
  remind: v.array(v.strictObject({ before: workflowDurationSchema })).exactOptional(),
  escalate: v.strictObject({ after: workflowDurationSchema, to: workflowAssigneeSchema, mode: v.enum(['add', 'reassign']) }).exactOptional(),
  onTimeout: v.enum(['outcome', 'none']),
})

export type SlaSpec = v.infer<typeof workflowSlaSchema>
