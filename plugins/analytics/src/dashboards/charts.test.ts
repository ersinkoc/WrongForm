import { expect, test, vi } from 'vitest'
import { registerChartWidgets } from './charts.js'

test('registers form charts and aggregates for the selected workflow publication', async () => {
  const formId = 'frm_00000000000000000000000001'
  const fieldId = 'nd_01'
  const workflowId = 'wfl_00000000000000000000000001'
  const viewId = 'svw_00000000000000000000000001'
  const pin = { keyVersion: 1, ciphertext: 'sealed' }
  const formMetrics = vi.fn(async () => ({
    title: 'Help requests', from: '2026-09-01', to: '2026-09-30',
    totals: { views: 160, starts: 110, submissions: 95 },
    days: [{ day: '2026-09-01', views: 0, starts: 0, submissions: 0 }, { day: '2026-09-02', views: 4, starts: 3, submissions: 1 }],
  }))
  const formChoiceDistribution = vi.fn(async () => ({
    title: 'Help requests', fieldLabel: 'Priority', fieldId: 'nd_01' as const, multiple: false,
    choices: [{ label: 'Normal', count: 8 }, { label: 'Critical', count: null }],
  }))
  const workflow = { title: 'Help requests', name: 'Review', version: 2, from: '2026-09-01T10:00:00Z', asOf: '2026-09-08T10:00:00Z', steps: [] }
  const workflowMetrics = vi.fn(async () => workflow)
  const results: Promise<unknown>[] = []
  registerChartWidgets({
    register(definition) {
      expect(definition.defaultSize).toEqual(['workflow', 'saved-view', 'ask'].includes(definition.name) ? { w: 8, h: 5 } : { w: 6, h: 4 })
      const inputs = definition.name === 'distribution' ? { formId, version: 3, fieldId, chart: 'pie' }
        : definition.name === 'workflow' ? { formId, workflowId, version: 2, days: 7 }
        : definition.name === 'saved-view' ? { formId, viewId }
        : definition.name === 'ask' ? { formId, pin }
        : definition.name === 'trend' ? { formId, metric: 'submissions' } : { formId }
      const config = definition.configSchema.safeParse(inputs)
      if (!config.success) expect.unreachable('Expected valid widget configuration')
      if (definition.name === 'workflow') expect(definition.configSchema.safeParse({ ...inputs, days: 15 }).success).toBe(false)
      results.push(definition.query(config.data, { formMetrics, formChoiceDistribution, workflowMetrics, tenantId: 'tenant', locale: 'en', signal: new AbortController().signal }))
    },
  })
  expect(formMetrics.mock.calls).toEqual([[formId], [formId]])
  expect(formChoiceDistribution.mock.calls).toEqual([[formId, 3, fieldId]])
  expect(workflowMetrics.mock.calls).toEqual([[formId, workflowId, 2, 7]])
  expect(await Promise.all(results)).toEqual([
    { kind: 'series', metric: 'submissions', title: 'Help requests', from: '2026-09-01', to: '2026-09-30',
      points: [{ day: '2026-09-01', value: 0 }, { day: '2026-09-02', value: 1 }] },
    { kind: 'funnel', title: 'Help requests', from: '2026-09-01', to: '2026-09-30', totals: { views: 160, starts: 110, submissions: 95 } },
    { kind: 'distribution', title: 'Help requests', version: 3, fieldId, fieldLabel: 'Priority', multiple: false,
      chart: 'pie', choices: [{ label: 'Normal', count: 8 }, { label: 'Critical', count: null }] },
    { kind: 'workflow', ...workflow },
    { formId, viewId },
    { formId, pin },
  ])
})
