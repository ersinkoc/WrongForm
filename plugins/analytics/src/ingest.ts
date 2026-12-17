import { defineServer, selectPublishedAnalyticsEvents } from '@wrongform/plugin-sdk'
import { registerMetricWidget } from './dashboards/metric.js'
import { registerChartWidgets } from './dashboards/charts.js'

export default defineServer(context => {
  context.services.provide('analytics.select-events', selectPublishedAnalyticsEvents)
  registerMetricWidget(context.dashboardWidgets)
  registerChartWidgets(context.dashboardWidgets)
})
