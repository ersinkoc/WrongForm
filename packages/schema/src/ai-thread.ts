import { v } from '@oxog/vld'

export const maxBuilderChatMessage = 6_000
const chatMessage = v.discriminatedUnion('role', [
  v.strictObject({ role: v.literal('user'), content: v.string().min(1).max(maxBuilderChatMessage) }),
  v.strictObject({ role: v.literal('assistant'), content: v.string().min(1).max(24_000) }),
])
export const builderChatMessagesSchema = v.array(chatMessage).max(200).refine(messages =>
  messages.length % 2 === 0 && messages.every(({ role }, index) => role === (index % 2 === 0 ? 'user' : 'assistant')),
'Expected complete pairs of chat messages')
export const builderChatTranscriptSchema = v.strictObject({ messages: builderChatMessagesSchema })

export const builderChatThreadIdSchema = v.string().regex(/^ath_[0-9A-HJKMNP-TV-Z]{26}$/u)
export const builderChatThreadSchema = v.strictObject({
  id: builderChatThreadIdSchema, title: v.string().min(1).max(160).nullable(), updatedAt: v.iso.datetime({ offset: true }),
})
export const builderChatThreadPageSchema = v.strictObject({
  items: v.array(builderChatThreadSchema).max(200), nextCursor: v.string().nullable(),
  current: builderChatThreadSchema.nullable(),
})

export type BuilderChatMessage = v.infer<typeof chatMessage>
export type BuilderChatTranscript = v.infer<typeof builderChatTranscriptSchema>
export type BuilderChatThread = v.infer<typeof builderChatThreadSchema>
export type BuilderChatThreadPage = v.infer<typeof builderChatThreadPageSchema>
