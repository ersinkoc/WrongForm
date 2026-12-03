import { v } from '@oxog/vld'

import { submissionIdSchema } from '@wrongform/builder-core/query'

export {
  submissionAttachmentSchema, submissionDetailSchema, submissionEventIdSchema, submissionEventSchema,
  submissionIdSchema, submissionListItemSchema, submissionSummarySchema, submissionsPageSchema,
} from '@wrongform/builder-core/query'

export const submissionBatchLimit = 200
export const submissionIdsSchema = v.array(submissionIdSchema).min(1).max(submissionBatchLimit)
  .refine(items => new Set(items).size === items.length, 'Choose distinct responses.')
