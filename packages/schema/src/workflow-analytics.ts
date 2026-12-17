import { v } from '@oxog/vld'
import { analyticsVersionSchema } from './analytics.js'
import { workflowStepIdSchema } from './workflow-primitives.js'

const count = v.number().int().min(0).max(Number.MAX_SAFE_INTEGER)
const milliseconds = count.nullable()

export const workflowAnalyticsListSchema = v.strictObject({
  items: v.array(v.strictObject({ id: v.string(), name: v.string(), version: analyticsVersionSchema })),
})

export const workflowAnalyticsSchema = v.strictObject({
  name: v.string(),
  version: analyticsVersionSchema,
  availableVersions: v.array(analyticsVersionSchema),
  from: v.iso.datetime({ offset: true }),
  asOf: v.iso.datetime({ offset: true }),
  steps: v.array(v.strictObject({
    id: workflowStepIdSchema,
    name: v.string(),
    completed: count,
    measured: count,
    averageMs: milliseconds,
    medianMs: milliseconds,
    approved: count,
    rejected: count,
    deadlines: count,
    breaches: count,
    waiting: count,
    waitingUnderHour: count,
    waitingUnderDay: count,
    waitingDayOrMore: count,
  })),
})

export type WorkflowAnalytics = v.infer<typeof workflowAnalyticsSchema>
export type WorkflowAnalyticsList = v.infer<typeof workflowAnalyticsListSchema>
