import { v } from '@oxog/vld'

export const settings = v.strictObject({})
export const runtimeSettings = settings.extend({
  apiKey: v.string().min(1).max(4_096).refine(value => !/[\r\n\0]/u.test(value), 'Invalid provider key.'),
})
export type AnthropicSettings = v.infer<typeof runtimeSettings>
