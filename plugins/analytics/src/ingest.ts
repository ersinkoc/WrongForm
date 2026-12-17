import { defineServer, selectPublishedAnalyticsEvents } from '@wrongform/plugin-sdk'

export default defineServer(({ services }) => {
  services.provide('analytics.select-events', selectPublishedAnalyticsEvents)
})
