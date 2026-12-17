import { readFile } from 'node:fs/promises'
import { escapeHtml, template } from '@oxog/strkit'
import { v } from '@oxog/vld'
import { workflowActionDecisionSchema } from '@wrongform/kernel'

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
  v.strictObject({ ...commonFields, template: v.enum(['workflow-respondent-status', 'workflow-tracking']), number: numberedFields.number, trackingUrl: publicUrl }),
  v.strictObject({ ...commonFields, template: v.literal('form-correction'), number: numberedFields.number, editUrl: publicUrl }),
  v.strictObject({ ...commonFields, template: v.enum(['export-ready', 'dashboard-report']), inboxUrl: publicUrl }),
  v.strictObject({ ...commonFields, template: v.literal('workflow-digest'), inboxUrl: publicUrl, count: v.number().int().positive() }),
  v.strictObject({ ...commonFields, template: v.literal('workflow-member'), inboxUrl: publicUrl,
    notice: v.enum(['task_assigned', 'task_reminded', 'task_reassigned', 'task_escalated', 'run_failed', 'workflow_notice']) }),
  v.strictObject({ ...commonFields, template: v.literal('workflow-approval'), number: numberedFields.number, actionUrl: publicUrl,
    decisions: v.array(workflowActionDecisionSchema).min(1).max(3) }),
])

type FormEmailInput = v.infer<typeof input>
const kinds = ['form-receipt', 'form-team', 'form-correction', 'export-ready', 'dashboard-report', 'workflow-approval', 'workflow-member', 'workflow-digest', 'workflow-respondent-status', 'workflow-tracking'] as const
const languages = ['en', 'tr'] as const
const approvalLabels = {
  en: { approved: 'Approve', rejected: 'Reject', changes_requested: 'Request changes' },
  tr: { approved: 'Onayla', rejected: 'Reddet', changes_requested: 'Düzeltme iste' },
} as const
const memberNotice = {
  en: {
    task_assigned: 'A workflow task was assigned to you',
    task_reminded: 'A workflow task is due soon',
    task_reassigned: 'A workflow task was transferred to you',
    task_escalated: 'A workflow task was escalated to you',
    run_failed: 'A workflow needs attention',
    workflow_notice: 'A workflow shared a response with you',
  },
  tr: {
    task_assigned: 'Sana bir akış görevi atandı',
    task_reminded: 'Bir akış görevinin süresi yaklaşıyor',
    task_reassigned: 'Bir akış görevi sana devredildi',
    task_escalated: 'Süresi yaklaşan bir akış görevi sana yönlendirildi',
    run_failed: 'Bir iş akışı inceleme bekliyor',
    workflow_notice: 'Bir iş akışı seninle yanıt paylaştı',
  },
} as const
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
    const data = { formTitle, count: 'count' in message ? String(message.count) : '', notice: message.template === 'workflow-member' ? memberNotice[language][message.notice] : '', number: 'number' in message ? String(message.number) : '',
      inboxUrl: 'inboxUrl' in message ? message.inboxUrl : '', editUrl: 'editUrl' in message ? message.editUrl : '', brand: brand.name }
    const escaped = Object.fromEntries(Object.entries(data).map(([key, text]) => [key, escapeHtml(text)]))
    const trackingUrl = 'trackingUrl' in message ? message.trackingUrl : undefined
    const trackingLabel = language === 'tr' ? 'Yanıtı takip et' : 'Track response'
    const tracking = trackingUrl ? `<p style="margin:20px 0 0;"><a href="${escapeHtml(trackingUrl)}" rel="noreferrer">${trackingLabel}</a></p>` : ''
    const actions = message.template === 'workflow-approval' ? message.decisions.map(decision => {
      const url = new URL(message.actionUrl)
      url.searchParams.set('d', decision)
      return { label: approvalLabels[language][decision], url: url.href }
    }) : []
    const links = actions.map(({ label, url }) => `<p style="margin:12px 0;"><a href="${escapeHtml(url)}" rel="noreferrer">${label}</a></p>`).join('')
    const content = template(source.html, escaped) + tracking + links
    const logo = brand.logoUrl ? `<img src="${escapeHtml(brand.logoUrl)}" alt="" width="44" height="44" style="vertical-align:middle;border-radius:8px;margin-right:10px;">` : ''
    const labels = answers.map(({ label, value }) =>
      `<p style="margin:0 0 12px;"><strong>${escapeHtml(label)}</strong><br><span style="white-space:pre-wrap;">${escapeHtml(value)}</span></p>`,
    )
    return {
      subject: template(source.subject, data).replace(/[\r\n\0]+/gu, ' ').trim(),
      text: [template(source.text, data).trim(), ...(trackingUrl ? [trackingLabel + ': ' + trackingUrl] : []),
        ...actions.map(({ label, url }) => label + ': ' + url), ...answers.map(({ label, value }) => label + ': ' + value)].join('\n\n'),
      html: template(frame, { language, brand: escapeHtml(brand.name), primary: brand.primary ?? '#1e40af', logo, content,
        answers: labels.length ? '<div style="border-top:1px solid #dce3ed;margin-top:24px;padding-top:16px;">' + labels.join('') + '</div>' : '' }).trim(),
    }
  }
}
