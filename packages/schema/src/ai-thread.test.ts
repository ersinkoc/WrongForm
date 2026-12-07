import { expect, test } from 'vitest'
import { builderChatTranscriptSchema } from './ai-thread.js'

const user = { role: 'user', content: 'Synthetic question' }
const assistant = { role: 'assistant', content: 'Synthetic answer' }

test('validates completed conversation pairs and caps transcript size', () => {
  expect(builderChatTranscriptSchema.safeParse({ messages: [] }).success).toBe(true)
  expect(builderChatTranscriptSchema.safeParse({ messages: [user, assistant] }).success).toBe(true)
  expect(builderChatTranscriptSchema.safeParse({ messages: [assistant, user] }).success).toBe(false)
  expect(builderChatTranscriptSchema.safeParse({ messages: [user] }).success).toBe(false)
  expect(builderChatTranscriptSchema.safeParse({ messages: Array.from({ length: 101 }, () => [user, assistant]).flat() }).success).toBe(false)
  expect(builderChatTranscriptSchema.safeParse({ messages: [user, { ...assistant, content: 'a'.repeat(24_001) }] }).success).toBe(false)
})
