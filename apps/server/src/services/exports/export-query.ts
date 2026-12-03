import { v } from '@oxog/vld'
import { exportIdSchema } from '@wrongform/builder-core/query'
import { tenantIdSchema } from '@wrongform/kernel'

export { exportFormatSchema, exportIdSchema, exportQuerySchema } from '@wrongform/builder-core/query'
export const exportRetentionMs = 7 * 24 * 60 * 60 * 1_000
export const exportJobPayload = v.strictObject({ tenantId: tenantIdSchema, exportId: exportIdSchema })
export type ExportJobPayload = v.infer<typeof exportJobPayload>
