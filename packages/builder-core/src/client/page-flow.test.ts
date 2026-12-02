import { emptySchema } from '@wrongform/schema'
import type { FormSchema } from '@wrongform/schema'
import { expect, test } from 'vitest'
import { pageFlow, planPageFlow } from './page-flow.js'

const start = { id: 'pg_01', children: [] } as const
const next = { id: 'pg_02', children: [] } as const
const empty = emptySchema('en')
const schema: FormSchema = { ...empty, settings: { ...empty.settings, mode: 'wizard' },
  pages: [{ ...start, children: [] }, { ...next, children: [] }] }
const registry = { fields: new Map(), functions: new Map() }
const original = { visible: '', next: [] }

test('plans ordered navigation and visibility as a single transaction of existing page operations', () => {
  const draft = { visible: 'false', next: [{ when: 'false', goto: '$submit' }, { when: 'true', goto: next.id }] } as const
  expect(planPageFlow(schema, start.id, original, draft, registry)).toEqual({ ops: [
    { kind: 'page.set', pageId: start.id, path: ['visible'], value: 'false' },
    { kind: 'page.set', pageId: start.id, path: ['next'], value: draft.next },
  ] })
  expect(planPageFlow(schema, start.id, original, original, registry)).toEqual({ ops: [] })
  const savedStart = { id: start.id, children: [], visible: draft.visible, next: [...draft.next] }
  const changed: FormSchema = { ...schema, pages: [savedStart, { id: next.id, children: [] }] }
  const current = pageFlow(savedStart)
  expect(planPageFlow(changed, start.id, current, original, registry)).toEqual({ ops: [
    { kind: 'page.unset', pageId: start.id, path: ['visible'] },
    { kind: 'page.unset', pageId: start.id, path: ['next'] },
  ] })
})

test('points to invalid expressions and unavailable destinations without accepting a change', () => {
  expect(planPageFlow(schema, start.id, original, { visible: '5', next: [] }, registry))
    .toEqual({ error: 'invalid', field: 'visible' })
  expect(planPageFlow(schema, start.id, original, { visible: '', next: [{ when: 'true and', goto: '$submit' }] }, registry))
    .toEqual({ error: 'invalid', field: 0 })
  expect(planPageFlow(schema, start.id, original, { visible: '', next: [{ when: 'true', goto: 'pg_missing' }] }, registry))
    .toEqual({ error: 'target', field: 0 })
})

test('protects a changed flow and ignores unrelated draft edits', () => {
  const updatedStart = { id: start.id, children: [], visible: 'true' }
  const changed: FormSchema = { ...schema, pages: [updatedStart, { id: next.id, children: [] }] }
  const draft = { visible: 'false', next: [] }
  expect(planPageFlow(changed, start.id, original, draft, registry)).toEqual({ error: 'conflict' })
  const unrelated: FormSchema = { ...schema, pages: [{ id: start.id, children: [] }, { id: next.id, children: [], visible: '3' }] }
  expect(planPageFlow(unrelated, start.id, original, draft, registry)).toHaveProperty('ops')
})
