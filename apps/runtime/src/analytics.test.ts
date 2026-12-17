import { afterEach, expect, test, vi } from 'vitest'
import type { FormViewProps } from '@wrongform/renderer'
import { createRespondentAnalytics } from './analytics.js'

type FocusChange = Parameters<NonNullable<FormViewProps['observeFieldFocus']>>[0]

const node = {
  id: 'nd_01', kind: 'field', key: 'name', type: 'core-fields/text', typeVersion: 1, props: {}, layout: { span: 12 },
} satisfies FocusChange['node']

afterEach(() => vi.useRealTimers())

test('batches interaction metadata and sends a completed session during navigation', () => {
  vi.useFakeTimers()
  const send = vi.fn(async () => {})
  const analytics = createRespondentAnalytics(send, false, Date.now)
  const element = {} as HTMLElement
  const change = { node, pageId: 'pg_01', element } as const
  analytics.open('pg_01')
  analytics.open('pg_01')
  analytics.observeFocus({ ...change, focused: true, hadError: false })
  vi.advanceTimersByTime(170)
  analytics.validation(node.id, 'core.required')
  analytics.observeFocus({ ...change, focused: false, hadError: true })
  analytics.selectPage('pg_02')
  analytics.submit()
  analytics.exit(false)
  expect(send).toHaveBeenCalledExactlyOnceWith([
    { kind: 'view' }, { kind: 'page_enter', pageId: 'pg_01' }, { kind: 'start' },
    { kind: 'field_focus', nodeId: node.id }, { kind: 'validation_error', nodeId: node.id, code: 'core.required' },
    { kind: 'field_blur', nodeId: node.id, durationMs: 170, hadError: true },
    { kind: 'page_leave', pageId: 'pg_01', durationMs: 170 }, { kind: 'page_enter', pageId: 'pg_02' },
    { kind: 'page_leave', pageId: 'pg_02', durationMs: 0 }, { kind: 'submit' },
  ], true)
})

test('applies privacy before delivery and sends nothing about sensitive or excluded fields', () => {
  vi.useFakeTimers()
  const restricted = vi.fn(async () => {})
  const tracker = createRespondentAnalytics(restricted, true)
  tracker.open('pg_01')
  tracker.interact()
  tracker.validation(node.id, 'invalid')
  tracker.submit()
  expect(restricted).toHaveBeenCalledExactlyOnceWith([{ kind: 'view' }, { kind: 'submit' }], true)

  const send = vi.fn(async () => {})
  const normal = createRespondentAnalytics(send, false)
  normal.open('pg_01')
  const change = { pageId: 'pg_01', element: {} as HTMLElement, focused: true, hadError: false } as const
  normal.observeFocus({ ...change, node: { ...node, sensitive: true } })
  normal.observeFocus({ ...change, node: { ...node, analytics: { exclude: true } } })
  vi.advanceTimersByTime(1_500)
  expect(send).toHaveBeenCalledExactlyOnceWith([{ kind: 'view' }, { kind: 'page_enter', pageId: 'pg_01' }], false)
})

test('caps batch size, tolerates failed delivery, and distinguishes cached exits from abandonment', async () => {
  vi.useFakeTimers()
  const send = vi.fn<(events: readonly unknown[], keepalive: boolean) => Promise<void>>().mockRejectedValue(new Error('offline'))
  const tracker = createRespondentAnalytics(send, false, () => 0)
  tracker.open('pg_01')
  for (let count = 0; count < 30; count++) tracker.validation(node.id, 'invalid')
  expect(send.mock.calls[0]?.[0]).toHaveLength(32)
  tracker.exit(true)
  expect(send).toHaveBeenCalledTimes(1)
  tracker.exit(false)
  tracker.exit(false)
  expect(send).toHaveBeenCalledTimes(2)
  expect(send).toHaveBeenLastCalledWith([
    { kind: 'page_leave', pageId: 'pg_01', durationMs: 0 }, { kind: 'abandon', pageId: 'pg_01' },
  ], true)
  await Promise.resolve()
})
