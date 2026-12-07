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

export type BuilderChatMessage = v.infer<typeof chatMessage>
export type BuilderChatTranscript = v.infer<typeof builderChatTranscriptSchema>
