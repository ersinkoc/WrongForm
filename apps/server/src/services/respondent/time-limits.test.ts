import { emptySchema, newId } from '@wrongform/kernel'
import { expect, test } from 'vitest'
import { enterPage, submissionTiming, timeLeft, timeLimitGraceMs } from './time-limits.js'

const base = emptySchema('en')
const [first, second] = ['pg_01', 'pg_02'] as const
const [color, secret] = [newId('nd'), newId('nd')]
type Schema = typeof base
const field = (id: Schema['pages'][number]['children'][number], key: string, extra = {}) =>
  ({ id, key, kind: 'field', type: 'core-fields/text', typeVersion: 1, props: {}, layout: { span: 12 }, ...extra }) as const
const form = (timing: Schema['settings']['timing'], pageLimit?: number, mode: 'wizard' | 'single' = 'wizard') => ({
  ...base, settings: { ...base.settings, mode, ...(timing && { timing }) },
  pages: [{ id: first, children: [color], ...(pageLimit !== undefined && { timeLimitSeconds: pageLimit }) }, { id: second, children: [secret] }],
  nodes: { [color]: field(color, 'color'), [secret]: field(secret, 'secret', { sensitive: true }) },
}) as Schema
const start = 1_000_000
const session = { startedAt: start, initialValues: {} }

test('adds up the time on a page across visits and never gives time back', () => {
  let clock = enterPage({}, first, start)
  expect(timeLeft(form(undefined, 60), start, clock, start)).toEqual({ formMs: null, pageMs: 60_000 })
  clock = enterPage(clock, first, start + 20_000)
  expect(timeLeft(form({ limitSeconds: 90 }, 60), start, clock, start + 20_000)).toEqual({ formMs: 70_000, pageMs: 40_000 })
  clock = enterPage(clock, second, start + 30_000)
  expect(timeLeft(form({ limitSeconds: 90 }, 60), start, clock, start + 100_000)).toEqual({ formMs: 0, pageMs: null })
  clock = enterPage(clock, first, start + 500_000)
  expect(timeLeft(form(undefined, 60), start, clock, start + 500_000)).toEqual({ formMs: null, pageMs: 30_000 })
  // A server clock that steps back must not extend the limit.
  expect(enterPage(clock, first, start).spent).toEqual({ [first]: 30_000, [second]: 470_000 })
})

test('decides on the form limit with the server clock and rejects late responses only when asked', () => {
  const limited = (onTimeout: 'submit' | 'flag' | 'block') => form({ limitSeconds: 60, onTimeout })
  const input = { values: {} }
  const deadline = start + 60_000 + timeLimitGraceMs
  for (const action of ['submit', 'flag', 'block'] as const) expect(submissionTiming(limited(action), session, deadline, input)).toEqual({ timeLimit: 'met' })
  for (const action of ['submit', 'flag'] as const) expect(submissionTiming(limited(action), session, deadline + 1, input)).toEqual({ timeLimit: 'exceeded' })
  expect(() => submissionTiming(limited('block'), session, deadline + 1, input)).toThrow(expect.objectContaining({ code: 'conflict.time_limit' }))
  expect(submissionTiming(form(undefined), session, deadline + 1, input)).toEqual({})
})

test('marks late pages and answers on a page that the server never saw open', () => {
  const schema = form(undefined, 60)
  const pageClock = enterPage({}, first, start)
  const values = { color: 'red' }
  expect(submissionTiming(schema, { ...session, pageClock }, start + 70_000, { values })).toEqual({ timeLimit: 'met' })
  expect(submissionTiming(schema, { ...session, pageClock }, start + 70_001, { values })).toEqual({ timeLimit: 'exceeded' })
  expect(submissionTiming(schema, session, start, { values })).toEqual({ timeLimit: 'exceeded' })
  expect(submissionTiming(schema, { ...session, initialValues: values }, start, { values })).toEqual({ timeLimit: 'met' })
  expect([null, '', false, [], [{ note: null }]].map(color => submissionTiming(schema, session, start, { values: { color } })))
    .toEqual(Array(5).fill({ timeLimit: 'met' }))
  expect(submissionTiming(form(undefined, 60, 'single'), session, start, { values })).toEqual({})
})

test('stores question times only when the form asks for them and leaves sensitive questions out', () => {
  const input = { values: {}, questionMs: { [color]: 9_999_999, [secret]: 10, [newId('nd')]: 10 } }
  expect(submissionTiming(form(undefined), session, start + 5_000, input)).toEqual({})
  expect(submissionTiming(form({ trackQuestions: true }), session, start + 5_000, input)).toEqual({ questionMs: { [color]: 5_000 } })
})
