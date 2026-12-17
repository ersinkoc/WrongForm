import { dashboardMetricConfigSchema } from '@wrongform/plugin-sdk'
import type { ServerContext } from '@wrongform/plugin-sdk'

export function registerMetricWidget(widgets: ServerContext['dashboardWidgets']) {
  widgets.register({
    name: 'count', label: { en: 'Form metric', tr: 'Form metriği' }, icon: 'chart', defaultSize: { w: 4, h: 2 },
    configSchema: dashboardMetricConfigSchema,
    async query({ formId, metric }, { formMetrics }) {
      const { totals, title, from, to } = await formMetrics(formId)
      return { kind: 'metric', metric, title, value: totals[metric], from, to }
    },
  })
}
