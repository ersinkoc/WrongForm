import { Mailer } from '@oxog/mailer'
import { v } from '@oxog/vld'
import { defineServer } from '@wrongform/plugin-sdk'
import type { NotifyChannelDef, NotifyMessage } from '@wrongform/plugin-sdk'

const smtpUrl = v.string().refine(value => {
  const url = URL.parse(value)
  return url !== null && ['smtp:', 'smtps:'].includes(url.protocol) && Boolean(url.hostname)
    && (url.pathname === '' || url.pathname === '/') && !url.search && !url.hash
}, 'Expected an SMTP server URL.')

const configSchema = v.strictObject({
  url: smtpUrl,
  from: v.string().refine(value => value.trim().length > 0 && !/[\r\n\0]/u.test(value), 'Expected an SMTP sender.'),
})
const linkSchema = v.string().refine(value => {
  const url = URL.parse(value)
  return url !== null && ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password
}, 'Expected a public link.')
const magicLink = v.strictObject({ url: linkSchema })
const invitation = v.strictObject({ url: linkSchema, tenantName: v.string().min(1) })

function render(message: NotifyMessage<string>): { subject: string; text: string } {
  const turkish = message.locale.toLowerCase().split('-')[0] === 'tr'
  if (message.template === 'magic-link') {
    const { url } = magicLink.parse(message.data)
    return {
      subject: turkish ? 'WrongForm giriş bağlantısı' : 'Your WrongForm sign-in link',
      text: turkish ? `WrongForm hesabınıza giriş yapın.\n\n${url}` : `Sign in to your WrongForm account.\n\n${url}`,
    }
  }
  if (message.template === 'invite') {
    const { url, tenantName } = invitation.parse(message.data)
    return {
      subject: turkish ? 'WrongForm kuruluş daveti' : 'Your WrongForm invitation',
      text: turkish ? `${tenantName} kuruluşuna davet edildiniz.\n\n${url}` : `You were invited to join ${tenantName}.\n\n${url}`,
    }
  }
  throw new Error('Unsupported notification template')
}

export const smtpChannel: NotifyChannelDef<v.infer<typeof configSchema>, string> = {
  name: 'email', configSchema, recipientSchema: v.email(),
  async send(message, config, { signal }) {
    signal.throwIfAborted()
    try {
      const content = render(message)
      const endpoint = new URL(config.url)
      const secure = endpoint.protocol === 'smtps:'
      const mailer = new Mailer({
        host: endpoint.hostname.replace(/^\[|\]$/gu, ''), secure,
        ...(endpoint.port && { port: Number(endpoint.port) }),
        ...(endpoint.username && { auth: { user: decodeURIComponent(endpoint.username), pass: decodeURIComponent(endpoint.password) } }),
        connectionTimeout: 5_000, socketTimeout: 10_000,
      })
      const failure = new Promise<never>((_, reject) => {
        mailer.on('error', () => reject(new Error('SMTP delivery failed')))
      })
      try {
        const result = await Promise.race([mailer.send({ from: config.from, to: message.to, ...content }), failure])
        return { providerId: result.messageId }
      } finally { await Promise.race([mailer.close(), failure]).catch(() => {}) }
    } catch {
      throw new Error('SMTP notification could not be delivered')
    }
  },
}

export default defineServer(ctx => { ctx.notifyChannels.register(smtpChannel) })
