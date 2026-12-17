import { defineServer, selectPublishedAnalyticsEvents } from '@wrongform/plugin-sdk'
import { registerMetricWidget } from './dashboards/metric.js'

export default defineServer(context => {
  context.services.provide('analytics.select-events', selectPublishedAnalyticsEvents)
  registerMetricWidget(context.dashboardWidgets)
})
