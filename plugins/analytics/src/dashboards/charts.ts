import { dashboardAskConfigSchema, dashboardDistributionConfigSchema, dashboardFormConfigSchema, dashboardMetricConfigSchema,
  dashboardSavedViewConfigSchema, dashboardWorkflowConfigSchema } from '@wrongform/plugin-sdk'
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
  widgets.register({
    name: 'workflow', label: { en: 'Workflow metrics', tr: 'İş akışı metrikleri' }, icon: 'chart', defaultSize: { w: 8, h: 5 },
    configSchema: dashboardWorkflowConfigSchema,
    async query({ formId, workflowId, version, days }, { workflowMetrics }) {
      return { kind: 'workflow', ...await workflowMetrics(formId, workflowId, version, days) }
    },
  })
  widgets.register({
    name: 'saved-view', label: { en: 'Saved response view', tr: 'Kayıtlı yanıt görünümü' }, icon: 'table', defaultSize: { w: 8, h: 5 },
    configSchema: dashboardSavedViewConfigSchema,
    async query(source) { return source },
  })
  widgets.register({
    name: 'ask', label: { en: 'Pinned question', tr: 'Sabit soru' }, icon: 'chart', defaultSize: { w: 8, h: 5 },
    configSchema: dashboardAskConfigSchema,
    async query(source) { return source },
  })
}
