import { dashboardDistributionConfigSchema, dashboardFormConfigSchema, dashboardMetricConfigSchema } from '@wrongform/plugin-sdk'
import type { ServerContext } from '@wrongform/plugin-sdk'

export function registerChartWidgets(widgets: ServerContext['dashboardWidgets']) {
  widgets.register({
    name: 'trend', label: { en: 'Daily trend', tr: 'Günlük eğilim' }, icon: 'chart', defaultSize: { w: 6, h: 4 },
    configSchema: dashboardMetricConfigSchema,
    async query({ formId, metric }, { formMetrics }) {
      const { title, from, to, days } = await formMetrics(formId)
      return { kind: 'series', metric, title, from, to, points: days.map(day => ({ day: day.day, value: day[metric] })) }
    },
  })
  widgets.register({
    name: 'funnel', label: { en: 'Conversion funnel', tr: 'Dönüşüm hunisi' }, icon: 'chart', defaultSize: { w: 6, h: 4 },
    configSchema: dashboardFormConfigSchema,
    async query({ formId }, { formMetrics }) {
      const { title, from, to, totals } = await formMetrics(formId)
      return { kind: 'funnel', title, from, to, totals }
    },
  })
  widgets.register({
    name: 'distribution', label: { en: 'Choice distribution', tr: 'Seçenek dağılımı' }, icon: 'chart', defaultSize: { w: 6, h: 4 },
    configSchema: dashboardDistributionConfigSchema,
    async query({ formId, version, fieldId, chart }, { formChoiceDistribution }) {
      const distribution = await formChoiceDistribution(formId, version, fieldId)
      return { kind: 'distribution', ...distribution, version, chart }
    },
  })
}
