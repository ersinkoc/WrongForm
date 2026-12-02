import { v } from '@oxog/vld'

const baseUrl = v.string().max(512).refine(value => {
  const url = URL.parse(value)
  return url !== null && url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash
}, 'Use an HTTPS API base URL without credentials.')

export const settings = v.strictObject({
  baseUrl: baseUrl.default('https://api.openai.com/v1'),
  tokenParameter: v.enum(['auto', 'max_completion_tokens', 'max_tokens']).default('auto'),
  includeUsage: v.boolean().default(true),
  selfHosted: v.boolean().default(false),
})

export const runtimeSettings = settings.extend({
  apiKey: v.string().min(1).max(4_096).refine(value => !/[\r\n\0]/u.test(value), 'Invalid provider key.').exactOptional(),
})
export type OpenAiSettings = v.infer<typeof runtimeSettings>
