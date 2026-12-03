import { v } from '@oxog/vld'
import { querySchema } from '@wrongform/builder-core/query'
import { tenantIdSchema } from '@wrongform/kernel'
import { submissionIdsSchema } from '../../api/schemas/submissions.js'

export const exportIdSchema = v.string().regex(/^exp_[0-9A-HJKMNP-TV-Z]{26}$/u)
export const exportFormatSchema = v.enum(['csv', 'json', 'xlsx', 'zip'])
export const exportQuerySchema = querySchema.omit({ sort: true }).extend({
  ids: submissionIdsSchema.exactOptional(),
  repeat: v.enum(['rows', 'tables']).exactOptional(),
  bom: v.boolean().exactOptional(),
  includeFiles: v.boolean().exactOptional(),
})
export const exportJobPayload = v.strictObject({ tenantId: tenantIdSchema, exportId: exportIdSchema })
export type ExportJobPayload = v.infer<typeof exportJobPayload>
