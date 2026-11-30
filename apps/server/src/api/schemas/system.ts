import { v } from '@oxog/vld'

export const openApiVersion = '3.1.2'
export const livenessSchema = v.strictObject({ status: v.literal('ok') })
export const readinessSchema = v.strictObject({ status: v.literal('ready') })
export const notReadySchema = v.strictObject({ status: v.literal('not_ready') })
const readinessStatus = v.enum(['ready', 'not_ready'])
export const platformHealthSchema = v.strictObject({
  status: readinessStatus,
  checks: v.strictObject({ postgres: readinessStatus, migrations: readinessStatus, criticalPlugins: readinessStatus }),
})
export const openApiDocumentSchema = v.strictObject({
  openapi: v.literal(openApiVersion),
  info: v.strictObject({ title: v.string(), version: v.string() }),
  paths: v.record(v.string(), v.unknown()),
  components: v.strictObject({ schemas: v.record(v.string(), v.unknown()) }),
})
