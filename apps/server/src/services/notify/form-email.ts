import { readFile } from 'node:fs/promises'
import { escapeHtml, template } from '@oxog/strkit'
import { v } from '@oxog/vld'

const publicUrl = v.string().max(2048).refine(value => {
  const parsed = URL.parse(value)
  return parsed !== null && (parsed.protocol === 'https:' || parsed.protocol === 'http:') && !parsed.username && !parsed.password
}, 'Expected a public HTTP URL.')

const commonFields = {
  locale: v.string().min(1).max(64),
  formTitle: v.string().min(1).max(200),
  brand: v.strictObject({
    name: v.string().min(1).max(160),
    primary: v.string().regex(/^#(?:[\da-f]{3}|[\da-f]{6})$/iu).exactOptional(),
    logoUrl: publicUrl.exactOptional(),
  }),
}
const numberedFields = {
  ...commonFields,
  number: v.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  answers: v.array(v.strictObject({ label: v.string().max(160), value: v.string().max(512) })).max(100).exactOptional(),
}
const input = v.discriminatedUnion('template', [
  v.strictObject({ ...numberedFields, template: v.literal('form-receipt'), trackingUrl: publicUrl.exactOptional() }),
  v.strictObject({ ...numberedFields, template: v.literal('form-team'), inboxUrl: publicUrl }),
  v.strictObject({ ...commonFields, template: v.literal('form-correction'), number: numberedFields.number, editUrl: publicUrl }),
  v.strictObject({ ...commonFields, template: v.literal('export-ready'), inboxUrl: publicUrl }),
])

type FormEmailInput = v.infer<typeof input>
const kinds = ['form-receipt', 'form-team', 'form-correction', 'export-ready'] as const
const languages = ['en', 'tr'] as const
type Assets = { readonly subject: string; readonly text: string; readonly html: string }

const readTemplate = (name: string) => readFile(new URL('./templates/' + name, import.meta.url), 'utf8')

export async function createFormEmailRenderer() {
  const [frame, entries] = await Promise.all([
    readTemplate('layout.html'),
    Promise.all(kinds.flatMap(kind => languages.map(async language => {
      const key = kind + '.' + language
      const [subject, text, html] = await Promise.all([
        readTemplate(key + '.subject'), readTemplate(key + '.txt'), readTemplate(key + '.html'),
      ])
      return [key, { subject, text, html }] as const
    }))),
  ])
  const assets: ReadonlyMap<string, Assets> = new Map(entries)

  return (value: FormEmailInput): Assets => {
    const message = input.parse(value)
    const language = message.locale.toLowerCase().split('-')[0] === 'tr' ? 'tr' : 'en'
    const source = assets.get(message.template + '.' + language)
    if (!source) throw new TypeError('The email template is unavailable')
    const { brand, formTitle } = message
    const answers = message.template === 'form-receipt' || message.template === 'form-team' ? message.answers ?? [] : []
    const data = { formTitle, number: 'number' in message ? String(message.number) : '',
      inboxUrl: 'inboxUrl' in message ? message.inboxUrl : '', editUrl: 'editUrl' in message ? message.editUrl : '', brand: brand.name }
    const escaped = Object.fromEntries(Object.entries(data).map(([key, text]) => [key, escapeHtml(text)]))
    const trackingUrl = message.template === 'form-receipt' ? message.trackingUrl : undefined
    const trackingLabel = language === 'tr' ? 'Yanıtı takip et' : 'Track response'
    const tracking = trackingUrl ? `<p style="margin:20px 0 0;"><a href="${escapeHtml(trackingUrl)}" rel="noreferrer">${trackingLabel}</a></p>` : ''
    const content = template(source.html, escaped) + tracking
    const logo = brand.logoUrl ? `<img src="${escapeHtml(brand.logoUrl)}" alt="" width="44" height="44" style="vertical-align:middle;border-radius:8px;margin-right:10px;">` : ''
    const labels = answers.map(({ label, value }) =>
      `<p style="margin:0 0 12px;"><strong>${escapeHtml(label)}</strong><br><span style="white-space:pre-wrap;">${escapeHtml(value)}</span></p>`,
    )
    return {
      subject: template(source.subject, data).replace(/[\r\n\0]+/gu, ' ').trim(),
      text: [template(source.text, data).trim(), ...(trackingUrl ? [trackingLabel + ': ' + trackingUrl] : []), ...answers.map(({ label, value }) => label + ': ' + value)].join('\n\n'),
      html: template(frame, { language, brand: escapeHtml(brand.name), primary: brand.primary ?? '#1e40af', logo, content,
        answers: labels.length ? '<div style="border-top:1px solid #dce3ed;margin-top:24px;padding-top:16px;">' + labels.join('') + '</div>' : '' }).trim(),
    }
  }
}
