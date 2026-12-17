import { v } from '@oxog/vld'
import { defineServer } from '@wrongform/plugin-sdk'
import type { NotifyChannelDef, NotifyMessage, PluginLogger, PluginNetContext } from '@wrongform/plugin-sdk'

const configuration = v.strictObject({
  webhookUrl: v.string().max(512).regex(/^https:\/\/hooks\.slack\.com\/services\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+$/u),
})
const recipientSchema = v.literal('channel')
const submissionId = v.string().regex(/^sub_[0-9A-HJKMNP-TV-Z]{26}$/u)
const taskId = v.string().regex(/^wft_[0-9A-HJKMNP-TV-Z]{26}$/u)
const runId = v.string().regex(/^wfr_[0-9A-HJKMNP-TV-Z]{26}$/u)
const submission = v.strictObject({ submissionId, number: v.number().int().positive().max(Number.MAX_SAFE_INTEGER) })
const task = v.strictObject({ taskId, runId })
const workflow = v.strictObject({ submissionId, runId })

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

export function createSlackChannel(net: PluginNetContext, log: Pick<PluginLogger, 'warn'>): NotifyChannelDef<v.infer<typeof configuration>, 'channel'> {
  function failure(reason: 'network' | 'provider_rejected' | 'invalid_response', status?: number): Error {
    const message = 'Slack notification could not be accepted'
    log.warn({ reason, ...(status !== undefined && { status }) }, message)
    return new Error(message)
  }
  return {
    name: 'channel', configSchema: configuration, recipientSchema,
    async send(message, config, { signal }) {
      signal.throwIfAborted()
      const selected = configuration.safeParse(config).data
      const text = render(message)
      if (!selected || !text || !recipientSchema.safeParse(message.to).success) throw new Error('Invalid Slack notification')
      let response: Response
      try {
        response = await net.fetch(selected.webhookUrl, {
          method: 'POST', redirect: 'error', signal,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text, mrkdwn: false }),
        })
      } catch {
        signal.throwIfAborted()
        throw failure('network')
      }
      if (response.status !== 200) {
        await response.body?.cancel().catch(() => {})
        throw failure('provider_rejected', response.status)
      }
      const result = await response.text().catch(() => '')
      signal.throwIfAborted()
      if (result.trim() !== 'ok') throw failure('invalid_response', response.status)
      return {}
    },
  }
}

export default defineServer(ctx => { ctx.notifyChannels.register(createSlackChannel(ctx.net, ctx.log)) })
