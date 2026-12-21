import { v } from '@oxog/vld'
import { workflowAssigneeSchema } from '@wrongform/plugin-sdk'
import type { EventData, StepResult, WorkflowStepDef } from '@wrongform/plugin-sdk'

const text = v.string().min(1)
const notifyConfig = v.strictObject({
  channel: text, recipients: v.array(workflowAssigneeSchema), template: text, includePdf: v.boolean().exactOptional(),
}).refine(({ channel, recipients }) => channel === 'slack' || channel === 'teams' ? recipients.length === 0 : recipients.length > 0)
const documentConfig = v.strictObject({ templateId: text.exactOptional(), attachToSubmission: v.literal(true) })
const webhookUrl = v.url().refine(value => {
  const url = new URL(value)
  return (url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password && !url.hash
}, 'Enter an HTTP or HTTPS callback without embedded credentials.')
const webhookConfig = v.strictObject({
  url: webhookUrl, payload: v.record(text).exactOptional(), secretRef: text.exactOptional(),
})
const emptyConfig = v.strictObject({})

function complete(outcome: string): StepResult {
  return { complete: { outcome } }
}

export const notifyStep = {
  name: 'notify', label: { en: 'Send notification', tr: 'Bildirim gönder' }, category: 'automatic', icon: 'bell',
  configSchema: notifyConfig, defaultConfig: { channel: 'in-app', recipients: [{ kind: 'role', roleKey: 'owner', mode: 'each' }], template: 'workflow' },
  outcomes: ['sent', 'failed'],
  async enter({ actions, config: { includePdf, ...config } }) {
    return complete(await actions.notify({ ...config, ...(includePdf !== undefined && { includePdf }) }) ? 'sent' : 'failed')
  },
} satisfies WorkflowStepDef<v.infer<typeof notifyConfig>>

export const generateDocumentStep = {
  name: 'generate-document', label: { en: 'Generate document', tr: 'Belge üret' }, category: 'automatic', icon: 'file-text',
  configSchema: documentConfig, defaultConfig: { attachToSubmission: true }, outcomes: ['done', 'failed'],
  async enter({ actions, config: { templateId, ...config } }) {
    return complete(await actions.generateDocument({ ...config, ...(templateId !== undefined && { templateId }) }) ? 'done' : 'failed')
  },
} satisfies WorkflowStepDef<v.infer<typeof documentConfig>>

export const webhookStep = {
  name: 'webhook', label: { en: 'Send webhook', tr: 'Webhook gönder' }, category: 'automatic', icon: 'webhook',
  configSchema: webhookConfig, defaultConfig: { url: 'https://example.com/callback' }, outcomes: ['ok', 'failed'],
  async enter(ctx) {
    const { url, payload, secretRef } = ctx.config
    const values = payload ? Object.fromEntries(Object.entries(payload).map(([field, source]) => [field, ctx.evaluate(source)]))
      : { submissionId: ctx.submission.id }
    const body = v.json<EventData>().safeParse(values)
    if (!body.success) throw new RangeError('workflow.invalid_webhook_payload')
    return complete(await ctx.actions.postWebhook({ url, body: body.data, ...(secretRef && { secretRef }) }) ? 'ok' : 'failed')
  },
} satisfies WorkflowStepDef<v.infer<typeof webhookConfig>>

export const aiClassifyStep = {
  name: 'ai-classify', label: { en: 'Classify response', tr: 'Yanıtı sınıflandır' }, category: 'automatic', icon: 'sparkles',
  configSchema: emptyConfig, defaultConfig: {},
  outcomes: (_config, context) => [...new Set([...(context?.classificationLabels ?? []), 'failed'])],
  async enter({ actions }) { return complete(await actions.classify() ?? 'failed') },
} satisfies WorkflowStepDef<v.infer<typeof emptyConfig>>
