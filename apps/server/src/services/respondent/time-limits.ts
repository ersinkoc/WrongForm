import { v } from '@oxog/vld'
import { nodesInScope } from '@wrongform/builder-core'
import type { FormSchema } from '@wrongform/builder-core'
import { pageIdSchema, pageTimeLimits, WfError } from '@wrongform/kernel'
import type { RespondentSubmission } from '../../api/schemas/respondent.js'
import { canonicalJsonHash } from '../canonical-json.js'

/** Time spent on each page as the server saw it. `since` is when the current page opened. */
export const pageClockSchema = v.strictObject({
  page: pageIdSchema.nullable().exactOptional(), since: v.number().exactOptional(), spent: v.record(v.number()).exactOptional(),
})
export type PageClock = v.infer<typeof pageClockSchema>

/** Covers the delay between the end of the time on the screen and the arrival of the request. */
export const timeLimitGraceMs = 10_000

export function enterPage(clock: PageClock, page: PageClock['page'], now: number): PageClock {
  const spent = { ...clock.spent }
  if (clock.page && clock.since !== undefined) spent[clock.page] = (spent[clock.page] ?? 0) + Math.max(0, now - clock.since)
  if (page) spent[page] ??= 0
  return { page: page ?? null, since: now, spent }
}

export function timeLeft(schema: FormSchema, startedAt: number, clock: PageClock, now: number) {
  const limit = schema.settings.timing?.limitSeconds
  const pageLimit = clock.page ? pageTimeLimits(schema).get(clock.page) : undefined
  const pageSpent = clock.page ? (clock.spent?.[clock.page] ?? 0) + (clock.since === undefined ? 0 : Math.max(0, now - clock.since)) : 0
  return {
    formMs: limit === undefined ? null : Math.max(0, startedAt + limit * 1_000 - now),
    pageMs: pageLimit === undefined || !clock.page ? null : Math.max(0, pageLimit * 1_000 - pageSpent),
  }
}

function answered(value: unknown): boolean {
  if (typeof value === 'object' && value !== null) return Object.values(value).some(answered)
  return value !== undefined && value !== null && value !== '' && value !== false
}
const sameAnswer = (value: unknown, initial: unknown) => initial !== undefined && canonicalJsonHash([value]) === canonicalJsonHash([initial])

interface TimedSession {
  readonly startedAt: number
  readonly pageClock?: PageClock | undefined
  readonly initialValues: Readonly<Record<string, unknown>>
}

/** Decides on the server's clock alone whether the response kept its limits, and which question times to store. */
export function submissionTiming(schema: FormSchema, { startedAt, pageClock = {}, initialValues }: TimedSession, now: number,
  { values, questionMs }: Pick<RespondentSubmission, 'values' | 'questionMs'>) {
  const { limitSeconds, onTimeout, trackQuestions } = schema.settings.timing ?? {}
  const elapsed = Math.max(0, now - startedAt)
  const formExceeded = limitSeconds !== undefined && elapsed > limitSeconds * 1_000 + timeLimitGraceMs
  if (formExceeded && onTimeout === 'block') throw new WfError('conflict.time_limit', 'The time limit of this form has passed')
  const pages = pageTimeLimits(schema)
  const { spent = {} } = enterPage(pageClock, null, now)
  const pageExceeded = schema.pages.some(page => {
    const limit = pages.get(page.id)
    if (limit === undefined) return false
    const time = spent[page.id]
    // Answers on a page whose opening the server never saw cannot be shown to be in time.
    if (time === undefined) return [...nodesInScope(schema.nodes, page.children)].some(node =>
      'key' in node && node.logic?.value === undefined && node.logic?.default === undefined && answered(values[node.key]) && !sameAnswer(values[node.key], initialValues[node.key]))
    return time > limit * 1_000 + timeLimitGraceMs
  })
  const tracked = trackQuestions && questionMs ? Object.entries(questionMs).flatMap(([id, ms]) => {
    const node = Object.entries(schema.nodes).find(([key]) => key === id)?.[1]
    return node?.kind === 'field' && !node.sensitive && !node.analytics?.exclude ? [[id, Math.min(ms, elapsed)] as const] : []
  }) : []
  return {
    ...((limitSeconds !== undefined || pages.size > 0) && { timeLimit: formExceeded || pageExceeded ? 'exceeded' as const : 'met' as const }),
    ...(tracked.length > 0 && { questionMs: Object.fromEntries(tracked) }),
  }
}
export type SubmissionTiming = ReturnType<typeof submissionTiming>
