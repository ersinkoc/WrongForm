import { v } from '@oxog/vld'
import { defineServer } from '@wrongform/plugin-sdk'
import type { NotifyChannelDef, NotifyMessage, PluginLogger, PluginNetContext } from '@wrongform/plugin-sdk'

const recipientSchema = v.string().regex(/^\+[1-9][0-9]{1,14}$/u)
const sender = v.union([recipientSchema, v.string().regex(/^[0-9]{3,8}$/u),
  v.string().regex(/^(?=[A-Za-z0-9 ]*[A-Za-z])[A-Za-z0-9 ]{1,11}$/u)])
const configuration = v.strictObject({
  accountSid: v.string().regex(/^AC[0-9a-f]{32}$/iu),
  apiKeySid: v.string().regex(/^SK[0-9a-f]{32}$/iu),
  apiKeySecret: v.string().min(1).max(255).regex(/^[\x21-\x7e]+$/u),
  from: sender,
})
const otp = v.strictObject({ code: v.string().regex(/^[0-9]{6}$/u) })
const plain = v.strictObject({ text: v.string().min(1).max(1600).refine(value => value.trim().length > 0) })
const accepted = v.object({ sid: v.string().regex(/^SM[0-9a-f]{32}$/iu),
  status: v.enum(['accepted', 'queued', 'sending', 'sent', 'delivered']) })

function render({ template, locale, data }: NotifyMessage<string>): string | undefined {
  if (template === 'sms-notification') return plain.safeParse(data).data?.text
  if (template !== 'form-verification-code') return
  const code = otp.safeParse(data).data?.code
  if (!code) return
  const turkish = locale.toLowerCase().split('-')[0] === 'tr'
  return turkish ? `WrongForm doğrulama kodunuz: ${code}` : `Your WrongForm verification code: ${code}`
}

export function createTwilioSms(net: PluginNetContext, log: Pick<PluginLogger, 'warn'>): NotifyChannelDef<v.infer<typeof configuration>, string> {
  function failure(reason: 'network' | 'provider_rejected' | 'invalid_response', status?: number): Error {
    const message = 'Twilio SMS could not be accepted'
    log.warn({ reason, ...(status !== undefined && { status }) }, message)
    return new Error(message)
  }
  return {
    name: 'sms', configSchema: configuration, recipientSchema,
    async send(message, config, { signal }) {
      signal.throwIfAborted()
      const Body = render(message)
      if (!Body) throw new Error('Invalid SMS request')
      const { accountSid, apiKeySid, apiKeySecret, from } = config
      const Authorization = 'Basic ' + Buffer.from(apiKeySid + ':' + apiKeySecret, 'utf8').toString('base64')
      let response: Response
      try {
        response = await net.fetch(`https://api.twilio.com/2010-04-01/Accounts/${accountSid}/Messages.json`, {
          method: 'POST', redirect: 'error', signal,
          headers: { Authorization, 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
          body: new URLSearchParams({ To: message.to, From: from, Body }),
        })
      } catch {
        signal.throwIfAborted()
        throw failure('network')
      }
      if (response.status !== 201) {
        await response.body?.cancel().catch(() => {})
        throw failure('provider_rejected', response.status)
      }
      const result = accepted.safeParse(await response.json().catch(() => undefined))
      if (!result.success) throw failure('invalid_response', response.status)
      return { providerId: result.data.sid }
    },
  }
}

export default defineServer(ctx => { ctx.notifyChannels.register(createTwilioSms(ctx.net, ctx.log)) })
