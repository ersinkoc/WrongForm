import { expect, test, vi } from 'vitest'
import { registerMetricWidget } from './metric.js'

test('registers a form KPI for each interaction total', async () => {
  const formId = 'frm_00000000000000000000000001'
  const formMetrics = vi.fn(async () => ({
    title: 'Help requests', from: '2026-09-01', to: '2026-09-30',
    totals: { views: 160, starts: 110, submissions: 95 },
    days: [],
  }))
  const results: Promise<unknown>[] = []
  registerMetricWidget({
    register(definition) {
      expect(definition.name).toBe('count')
      expect(definition.configSchema.safeParse({ formId, metric: 'invalid' }).success).toBe(false)
      for (const metric of ['views', 'starts', 'submissions']) {
        const config = definition.configSchema.safeParse({ formId, metric })
        if (!config.success) expect.unreachable('Expected valid widget configuration')
        results.push(definition.query(config.data, { formMetrics, formChoiceDistribution: vi.fn(), workflowMetrics: vi.fn(),
          tenantId: 'tenant', locale: 'en', signal: new AbortController().signal }))
      }
    },
  })
  expect(formMetrics.mock.calls).toEqual([[formId], [formId], [formId]])
  expect(await Promise.all(results)).toEqual([
    { kind: 'metric', metric: 'views', title: 'Help requests', value: 160, from: '2026-09-01', to: '2026-09-30' },
    { kind: 'metric', metric: 'starts', title: 'Help requests', value: 110, from: '2026-09-01', to: '2026-09-30' },
    { kind: 'metric', metric: 'submissions', title: 'Help requests', value: 95, from: '2026-09-01', to: '2026-09-30' },
  ])
})
