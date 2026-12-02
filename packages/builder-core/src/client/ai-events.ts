import { v } from '@oxog/vld'
import { formSchema } from '@wrongform/schema'
import { transactionSchema } from '../ops/schemas.js'
import { aiGenerationBaseSchema } from './ai-generation.js'

export const builderAiEventSchema = v.discriminatedUnion('type', [
  v.strictObject({ type: v.literal('attempt'), number: v.number().int().min(1).max(3) }),
  v.strictObject({ type: v.literal('text'), delta: v.string() }),
  v.strictObject({
    type: v.literal('proposal'), transaction: transactionSchema, preview: formSchema,
    base: aiGenerationBaseSchema.exactOptional(), original: formSchema.exactOptional(),
  }),
  v.strictObject({ type: v.literal('done') }),
  v.strictObject({ type: v.literal('error'), code: v.string().min(1).max(120) }),
])
export type BuilderAiEvent = v.infer<typeof builderAiEventSchema>
