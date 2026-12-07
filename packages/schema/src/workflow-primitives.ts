import { v } from '@oxog/vld'

export const workflowStepIdSchema = v.string().regex(/^st_[A-Za-z0-9_]{1,64}$/u)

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
