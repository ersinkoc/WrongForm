import { expect, test } from 'vitest'
import { respondentAnalyticsBatchSchema, selectPublishedAnalyticsEvents } from './analytics.js'
import { emptySchema } from './empty-schema.js'
import type { FieldNode, FormSchema } from './types.js'

const field = {
  id: 'nd_01', kind: 'field', type: 'core-fields/text', typeVersion: 1,
  key: 'name', props: {}, layout: { span: 12 },
} satisfies FieldNode

const form = emptySchema('en')
const published: FormSchema = {
  ...form,
  settings: { ...form.settings, analytics: { enabled: true } },
  pages: form.pages.map(page => ({ ...page, id: 'pg_01' })),
  nodes: {
    nd_01: field,
    nd_02: { ...field, id: 'nd_02', analytics: { exclude: true } },
    nd_03: { ...field, id: 'nd_03', sensitive: true },
    nd_04: { id: 'nd_04', kind: 'display', type: 'core-display/text', typeVersion: 1, props: {}, layout: { span: 12 } },
  },
}

test('accepts each documented interaction with its own metadata', () => {
  const events = [
    { kind: 'view' }, { kind: 'start' }, { kind: 'submit' },
    { kind: 'page_enter', pageId: 'pg_01' },
    { kind: 'page_leave', pageId: 'pg_01', durationMs: 1800 },
    { kind: 'field_focus', nodeId: 'nd_01' },
    { kind: 'field_blur', nodeId: 'nd_01', durationMs: 0, hadError: true },
    { kind: 'validation_error', nodeId: 'nd_01', code: 'core.required' },
    { kind: 'abandon', pageId: 'pg_01' },
  ]
  expect(respondentAnalyticsBatchSchema.parse({ events })).toEqual({ events })
})

test.each([
  { kind: 'field_focus', nodeId: 'nd_01', value: 'answer' },
  { kind: 'view', url: '/private' },
  { kind: 'validation_error', nodeId: 'nd_01', code: 'arbitrary text' },
  { kind: 'page_enter', pageId: 'nd_01' },
  { kind: 'page_leave', pageId: 'pg_01', durationMs: -1 },
  { kind: 'page_leave', pageId: 'pg_01', durationMs: 1.5 },
  { kind: 'page_leave', pageId: 'pg_01', durationMs: 86_400_001 },
])('rejects invalid metadata (%#)', event => {
  expect(respondentAnalyticsBatchSchema.safeParse({ events: [event] }).success).toBe(false)
})

test('rejects empty or oversized batches and extra batch properties', () => {
  const view = { kind: 'view' }
  expect(respondentAnalyticsBatchSchema.safeParse({ events: [] }).success).toBe(false)
  expect(respondentAnalyticsBatchSchema.safeParse({ events: Array.from({ length: 65 }, () => view) }).success).toBe(false)
  expect(respondentAnalyticsBatchSchema.safeParse({ events: [view], session: 'secret' }).success).toBe(false)
})

test('limits events using the published form and request privacy setting', () => {
  const { events } = respondentAnalyticsBatchSchema.parse({ events: [
    { kind: 'view' }, { kind: 'start' }, { kind: 'submit' },
    { kind: 'field_focus', nodeId: 'nd_01' },
    { kind: 'field_focus', nodeId: 'nd_02' },
    { kind: 'field_focus', nodeId: 'nd_03' },
    { kind: 'field_focus', nodeId: 'nd_04' },
    { kind: 'field_focus', nodeId: 'nd_05' },
    { kind: 'page_enter', pageId: 'pg_01' },
    { kind: 'abandon', pageId: 'pg_02' },
  ] })
  expect(selectPublishedAnalyticsEvents(form, events, false)).toEqual([])
  expect(selectPublishedAnalyticsEvents(published, events, true)).toEqual([{ kind: 'view' }, { kind: 'submit' }])
  expect(selectPublishedAnalyticsEvents(published, events, false)).toEqual([
    { kind: 'view' }, { kind: 'start' }, { kind: 'submit' },
    { kind: 'field_focus', nodeId: 'nd_01' }, { kind: 'page_enter', pageId: 'pg_01' },
  ])
})
