import { expect, test, vi } from 'vitest'
import { registerChartWidgets } from './charts.js'

test('registers a metric-specific daily trend and a three-stage funnel', async () => {
  const formId = 'frm_00000000000000000000000001'
  const formMetrics = vi.fn(async () => ({
    title: 'Help requests', from: '2026-09-01', to: '2026-09-30',
    totals: { views: 160, starts: 110, submissions: 95 },
    days: [{ day: '2026-09-01', views: 0, starts: 0, submissions: 0 }, { day: '2026-09-02', views: 4, starts: 3, submissions: 1 }],
  }))
  const results: Promise<unknown>[] = []
  registerChartWidgets({
    register(definition) {
      expect(definition.defaultSize).toEqual({ w: 6, h: 4 })
      const inputs = definition.name === 'trend' ? { formId, metric: 'submissions' } : { formId }
      const config = definition.configSchema.safeParse(inputs)
      if (!config.success) expect.unreachable('Expected valid widget configuration')
      results.push(definition.query(config.data, { formMetrics, tenantId: 'tenant', locale: 'en', signal: new AbortController().signal }))
    },
  })
  expect(formMetrics.mock.calls).toEqual([[formId], [formId]])
  expect(await Promise.all(results)).toEqual([
    { kind: 'series', metric: 'submissions', title: 'Help requests', from: '2026-09-01', to: '2026-09-30',
      points: [{ day: '2026-09-01', value: 0 }, { day: '2026-09-02', value: 1 }] },
    { kind: 'funnel', title: 'Help requests', from: '2026-09-01', to: '2026-09-30', totals: { views: 160, starts: 110, submissions: 95 } },
  ])
})
