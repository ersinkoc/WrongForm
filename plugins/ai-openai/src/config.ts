import { v } from '@oxog/vld'

const baseUrl = v.string().max(512).refine(value => {
  const url = URL.parse(value)
  return url !== null && url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash
}, 'Use an HTTPS API base URL without credentials.')

export const settings = v.strictObject({
  baseUrl: baseUrl.meta({ title: 'API address',
    'x-wrongform-label': { en: 'API address', tr: 'API adresi' },
    'x-wrongform-help': {
      en: 'The HTTPS address of an OpenAI-compatible service.',
      tr: 'OpenAI uyumlu hizmetin HTTPS adresi.',
    } }).default('https://api.openai.com/v1'),
  tokenParameter: v.enum(['auto', 'max_completion_tokens', 'max_tokens']).meta({ title: 'Token limit parameter',
    'x-wrongform-label': { en: 'Token limit parameter', tr: 'Token sınırı parametresi' },
    'x-wrongform-help': {
      en: 'The request field that limits the length of an answer. Automatic suits most services.',
      tr: 'Yanıt uzunluğunu sınırlayan istek alanı. Otomatik, çoğu hizmete uyar.',
    },
    'x-wrongform-options': { auto: { en: 'Automatic', tr: 'Otomatik' } } }).default('auto'),
  includeUsage: v.boolean().meta({ title: 'Request token usage',
    'x-wrongform-label': { en: 'Request token usage', tr: 'Token kullanımını iste' },
    'x-wrongform-help': {
      en: 'Turn this off if the service rejects usage reporting in streamed answers.',
      tr: 'Hizmet, akışlı yanıtlarda kullanım bilgisini reddediyorsa kapatın.',
    } }).default(true),
  selfHosted: v.boolean().meta({ title: 'Self-hosted service',
    'x-wrongform-label': { en: 'Self-hosted service', tr: 'Kendi barındırdığınız hizmet' } }).default(false),
})

export const runtimeSettings = settings.extend({
  apiKey: v.string().min(1).max(4_096).refine(value => !/[\r\n\0]/u.test(value), 'Invalid provider key.').exactOptional(),
})
export type OpenAiSettings = v.infer<typeof runtimeSettings>
