import { v } from '@oxog/vld'
import { defineServer } from '@wrongform/plugin-sdk'
import type { NotifyChannelDef, NotifyMessage, PluginLogger, PluginNetContext } from '@wrongform/plugin-sdk'

const configuration = v.strictObject({
  webhookUrl: v.string().max(1024).refine(isWorkflowsTriggerUrl, 'Expected a Teams Workflows trigger URL.'),
})
const recipientSchema = v.literal('channel')
const submissionId = v.string().regex(/^sub_[0-9A-HJKMNP-TV-Z]{26}$/u)
const taskId = v.string().regex(/^wft_[0-9A-HJKMNP-TV-Z]{26}$/u)
const runId = v.string().regex(/^wfr_[0-9A-HJKMNP-TV-Z]{26}$/u)
const submission = v.strictObject({ submissionId, number: v.number().int().positive().max(Number.MAX_SAFE_INTEGER) })
const task = v.strictObject({ taskId, runId })
const workflow = v.strictObject({ submissionId, runId })

const host = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.api\.powerplatform\.com$/u
const guid = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
const triggerPath = new RegExp(`^/utilities/webhooks/trigger/${guid}/direct(?:/cu/[0-9]+)?/workflows/${guid}/invoke$`, 'iu')
const signatureParameters = new Set(['api-version', 'sp', 'sig', 'source'])

function isWorkflowsTriggerUrl(candidate: string): boolean {
  let url: URL
  try { url = new URL(candidate) } catch { return false }
  if (url.protocol !== 'https:' || url.username || url.password || url.port || url.hash) return false
  if (!host.test(url.hostname) || !triggerPath.test(url.pathname)) return false
  const names = [...url.searchParams.keys()]
  return names.length === new Set(names).size && names.every(name => signatureParameters.has(name))
    && (url.searchParams.get('sp') ?? '').length > 0 && (url.searchParams.get('sig') ?? '').length > 0
}

function render({ template, locale, data, attachments, content }: NotifyMessage<'channel'>): string | undefined {
  if (attachments?.length || content) return
  const turkish = locale.toLowerCase().split('-')[0] === 'tr'
  switch (template) {
    case 'submission-created': {
      const event = submission.safeParse(data).data
      return event && (turkish
        ? `Yeni WrongForm yanıtı #${event.number} (${event.submissionId}).`
        : `New WrongForm response #${event.number} (${event.submissionId}).`)
    }
    case 'task-assigned': {
      const event = task.safeParse(data).data
      return event && (turkish
        ? `WrongForm akışı ${event.runId} için yeni görev ${event.taskId}.`
        : `New WrongForm task ${event.taskId} in workflow run ${event.runId}.`)
    }
    case 'workflow-notice': {
      const event = workflow.safeParse(data).data
      return event && (turkish
        ? `WrongForm iş akışı bildirimi. Akış ${event.runId}, yanıt ${event.submissionId}.`
        : `WrongForm workflow notification. Run ${event.runId}, response ${event.submissionId}.`)
    }
  }
}

function card(text: string) {
  return {
    type: 'message',
    attachments: [{
      contentType: 'application/vnd.microsoft.card.adaptive',
      content: {
        type: 'AdaptiveCard', version: '1.4', $schema: 'http://adaptivecards.io/schemas/adaptive-card.json',
        body: [{ type: 'TextBlock', wrap: true, text }],
      },
    }],
  }
}

export function createTeamsChannel(net: PluginNetContext, log: Pick<PluginLogger, 'warn'>): NotifyChannelDef<v.infer<typeof configuration>, 'channel'> {
  function failure(reason: 'network' | 'provider_rejected' | 'invalid_response', status?: number): Error {
    const message = 'Teams notification could not be accepted'
    log.warn({ reason, ...(status !== undefined && { status }) }, message)
    return new Error(message)
  }
  return {
    name: 'channel', configSchema: configuration, recipientSchema,
    async send(message, config, { signal }) {
      signal.throwIfAborted()
      const selected = configuration.safeParse(config).data
      const text = render(message)
      if (!selected || !text || !recipientSchema.safeParse(message.to).success) throw new Error('Invalid Teams notification')
      let response: Response
      try {
        response = await net.fetch(selected.webhookUrl, {
          method: 'POST', redirect: 'error', signal,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(card(text)),
        })
      } catch {
        signal.throwIfAborted()
        throw failure('network')
      }
      await response.body?.cancel().catch(() => {})
      signal.throwIfAborted()
      if (response.status !== 202) {
        throw failure(response.status >= 200 && response.status < 300 ? 'invalid_response' : 'provider_rejected', response.status)
      }
      return {}
    },
  }
}

export default defineServer(ctx => { ctx.notifyChannels.register(createTeamsChannel(ctx.net, ctx.log)) })
