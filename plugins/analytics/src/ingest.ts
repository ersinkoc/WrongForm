import { defineServer, selectPublishedAnalyticsEvents } from '@wrongform/plugin-sdk'
import { registerMetricWidget } from './dashboards/metric.js'
import { registerChartWidgets } from './dashboards/charts.js'
import { analyticsRetentionSettings, startAnalyticsEventRetentionWorker } from './retention.js'
import type { ContentRouter, Databases, Queue } from './retention.js'

export default defineServer(context => {
  context.services.provide('analytics.select-events', selectPublishedAnalyticsEvents)
  context.services.provide('analytics.retention', (queue: Queue, database: Databases, content?: ContentRouter) =>
    startAnalyticsEventRetentionWorker(queue, database,
      analyticsRetentionSettings.parse(context.config.platform()).enabled, content))
  registerMetricWidget(context.dashboardWidgets)
  registerChartWidgets(context.dashboardWidgets)
})
