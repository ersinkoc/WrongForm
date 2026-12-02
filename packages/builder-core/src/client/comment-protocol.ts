import { v } from '@oxog/vld'
import type { Result } from '@oxog/vld'
import { nodeIdSchema, pageIdSchema } from '@wrongform/schema'
import type { TransportFailure } from './transport.js'

export const commentIdSchema = v.string().regex(/^cmt_[0-9A-HJKMNP-TV-Z]{26}$/u)
const anchor = v.union([v.strictObject({ nodeId: nodeIdSchema }), v.strictObject({ pageId: pageIdSchema })]).nullable()
const body = v.string().trim().min(1).max(8_000).refine(text => !text.includes('\0'), 'A comment cannot contain a null character.')
const timestamp = v.iso.datetime({ offset: true })
export const formCommentSchema = v.strictObject({
  id: commentIdSchema, parentId: commentIdSchema.nullable(), anchor, anchorUnavailable: v.boolean(),
  authorId: v.string(), authorName: v.string().nullable(), body, createdAt: timestamp, resolvedAt: timestamp.nullable(),
})
const count = v.number().int().min(0)
export const formCommentCountsSchema = v.strictObject({ total: count, nodes: v.record(nodeIdSchema, count) })
export const formCommentPageSchema = v.strictObject({ items: v.array(formCommentSchema), nextCursor: v.string().nullable() })
export const createFormCommentSchema = v.union([
  v.strictObject({ body, parentId: commentIdSchema }),
  v.strictObject({ body, anchor: anchor.exactOptional() }),
])
export const updateFormCommentSchema = v.strictObject({ resolved: v.boolean() })

export type FormComment = v.infer<typeof formCommentSchema>
export type FormCommentCounts = v.infer<typeof formCommentCountsSchema>
export type FormCommentPage = v.infer<typeof formCommentPageSchema>
export type CreateFormComment = v.infer<typeof createFormCommentSchema>

export interface CommentTransport {
  commentCounts(signal: AbortSignal): Promise<Result<FormCommentCounts, TransportFailure>>
  listComments(options: { readonly parentId?: string; readonly cursor?: string }, signal: AbortSignal): Promise<Result<FormCommentPage, TransportFailure>>
  createComment(input: CreateFormComment, key: string, signal: AbortSignal): Promise<Result<FormComment, TransportFailure>>
  resolveComment(id: string, resolved: boolean, signal: AbortSignal): Promise<Result<FormComment, TransportFailure>>
}
