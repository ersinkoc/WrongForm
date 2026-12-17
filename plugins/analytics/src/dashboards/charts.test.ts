import { expect, test, vi } from 'vitest'
import { registerChartWidgets } from './charts.js'

test('registers daily trends, funnels and already-masked response distributions', async () => {
  const formId = 'frm_00000000000000000000000001'
  const fieldId = 'nd_01'
  const formMetrics = vi.fn(async () => ({
    title: 'Help requests', from: '2026-09-01', to: '2026-09-30',
    totals: { views: 160, starts: 110, submissions: 95 },
    days: [{ day: '2026-09-01', views: 0, starts: 0, submissions: 0 }, { day: '2026-09-02', views: 4, starts: 3, submissions: 1 }],
  }))
  const formChoiceDistribution = vi.fn(async () => ({
    title: 'Help requests', fieldLabel: 'Priority', fieldId: 'nd_01' as const, multiple: false,
    choices: [{ label: 'Normal', count: 8 }, { label: 'Critical', count: null }],
  }))
  const results: Promise<unknown>[] = []
  registerChartWidgets({
    register(definition) {
      expect(definition.defaultSize).toEqual({ w: 6, h: 4 })
      const inputs = definition.name === 'distribution' ? { formId, version: 3, fieldId, chart: 'pie' }
        : definition.name === 'trend' ? { formId, metric: 'submissions' } : { formId }
      const config = definition.configSchema.safeParse(inputs)
      if (!config.success) expect.unreachable('Expected valid widget configuration')
      results.push(definition.query(config.data, { formMetrics, formChoiceDistribution, tenantId: 'tenant', locale: 'en', signal: new AbortController().signal }))
    },
  })
  expect(formMetrics.mock.calls).toEqual([[formId], [formId]])
  expect(formChoiceDistribution.mock.calls).toEqual([[formId, 3, fieldId]])
  expect(await Promise.all(results)).toEqual([
    { kind: 'series', metric: 'submissions', title: 'Help requests', from: '2026-09-01', to: '2026-09-30',
      points: [{ day: '2026-09-01', value: 0 }, { day: '2026-09-02', value: 1 }] },
    { kind: 'funnel', title: 'Help requests', from: '2026-09-01', to: '2026-09-30', totals: { views: 160, starts: 110, submissions: 95 } },
    { kind: 'distribution', title: 'Help requests', version: 3, fieldId, fieldLabel: 'Priority', multiple: false,
      chart: 'pie', choices: [{ label: 'Normal', count: 8 }, { label: 'Critical', count: null }] },
  ])
})
