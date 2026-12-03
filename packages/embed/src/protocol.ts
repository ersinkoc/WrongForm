import { v } from '@oxog/vld'

const message = v.discriminatedUnion('type', [
  v.strictObject({ type: v.literal('wf:resize'), height: v.number().int().min(1).max(16_384) }),
  v.strictObject({ type: v.literal('wf:page'), pageId: v.string().min(1).max(128) }),
  v.strictObject({
    type: v.literal('wf:submitted'), submissionId: v.string().regex(/^sub_[0-9A-HJKMNP-TV-Z]{26}$/u),
    number: v.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  }),
  v.strictObject({ type: v.literal('wf:close') }),
])

export type EmbedMessage = v.infer<typeof message>
export const parseEmbedMessage = (data: unknown): EmbedMessage | undefined => message.safeParse(data).data
