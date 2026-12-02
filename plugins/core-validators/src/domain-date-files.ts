import { v } from '@oxog/vld'
import { defineValidator, fileRefSchema } from '@wrongform/plugin-sdk/client'

const hostnameLabel = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/u
const domain = v.string().trim().toLowerCase().max(253).refine(value => {
  const labels = value.split('.')
  return labels.length >= 2 && labels.every(label => hostnameLabel.test(label))
}, 'Use a DNS domain such as example.test.')
const emailParams = v.strictObject({
  domains: v.array(domain).min(1).meta({ 'x-wrongform-ui': 'string-list' }),
  allowSubdomains: v.boolean().default(false),
}).meta({ examples: [{ domains: ['example.test'], allowSubdomains: false }] })
const email = v.string().email()

export const emailDomain = defineValidator<v.infer<typeof emailParams>>({
  name: 'email-domain', appliesTo: ['string'], paramsSchema: emailParams, messageKey: 'core-validators.email-domain',
  validate(value, { domains, allowSubdomains }) {
    if (typeof value !== 'string') return null
    const address = value.trim()
    const host = email.safeParse(address).success ? address.slice(address.lastIndexOf('@') + 1).toLowerCase() : ''
    if (domains.some((allowed: string) => host === allowed || allowSubdomains && host.endsWith(`.${allowed}`))) return null
    return { code: 'core-validators.email-domain', message: { en: 'Use an email address from an approved domain.', tr: 'İzin verilen bir alan adına ait e-posta adresi gir.' } }
  },
  ai: { description: 'Requires an email hostname from the configured allowlist. Can include subordinate domains at DNS label boundaries.' },
})

const calendarDate = v.string().date().refine(value => !value.startsWith('0000-'), 'Use a calendar date.')
  .meta({ 'x-wrongform-ui': 'calendar-date' })
const dateRangeParams = v.strictObject({ earliest: calendarDate, latest: calendarDate })
  .refine(({ earliest, latest }) => earliest <= latest, 'The first day must be on or before the last day.')
  .meta({ examples: [{ earliest: '2026-03-01', latest: '2026-03-31' }] })

export const dateRange = defineValidator<v.infer<typeof dateRangeParams>>({
  name: 'date-range', appliesTo: ['date'], paramsSchema: dateRangeParams, messageKey: 'core-validators.date-range',
  validate(value, { earliest, latest }) {
    if (typeof value !== 'string' || value >= earliest && value <= latest) return null
    return { code: 'core-validators.date-range', message: {
      en: `Choose a date from ${earliest} to ${latest}.`, tr: `${earliest} ile ${latest} arasında bir tarih seç.`,
    } }
  },
  ai: { description: 'Limits a calendar date to earliest and latest YYYY-MM-DD values, inclusive.' },
})

const files = v.union([fileRefSchema, v.array(fileRefSchema)])
const fileTypes = ['file', { kind: 'list', item: 'file' }] as const
const mime = v.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/u)
const mimeParams = v.strictObject({ mimeTypes: v.array(mime).min(1).meta({ 'x-wrongform-ui': 'string-list' }) })
  .meta({ examples: [{ mimeTypes: ['application/pdf'] }] })
const sizeParams = v.strictObject({ maxSizeMb: v.number().positive() })

function attachments(value: unknown) {
  const parsed = files.safeParse(value)
  if (!parsed.success) return []
  return Array.isArray(parsed.data) ? parsed.data : [parsed.data]
}

export const fileType = defineValidator<v.infer<typeof mimeParams>>({
  name: 'file-type', appliesTo: fileTypes, paramsSchema: mimeParams, messageKey: 'core-validators.file-type',
  validate(value, { mimeTypes }) {
    if (attachments(value).every(file => mimeTypes.includes(file.mime.toLowerCase()))) return null
    return { code: 'core-validators.file-type', message: { en: 'Use an approved attachment type.', tr: 'İzin verilen bir dosya türünü kullan.' } }
  },
  ai: { description: 'Requires every attachment to match an exact MIME type such as image/png or application/pdf.' },
})

export const fileSize = defineValidator<v.infer<typeof sizeParams>>({
  name: 'file-size', appliesTo: fileTypes, paramsSchema: sizeParams, messageKey: 'core-validators.file-size',
  expressions: { maxSizeMb: 'number' },
  validate(value, { maxSizeMb }) {
    if (attachments(value).every(file => file.size <= maxSizeMb * 1024 ** 2)) return null
    return { code: 'core-validators.file-size', message: {
      en: `Use attachments no larger than ${maxSizeMb} MiB each.`, tr: `Her biri en fazla ${maxSizeMb} MiB olan ekleri kullan.`,
    } }
  },
  ai: { description: 'Requires each attachment to fit a positive maximum size in MiB.' },
})
