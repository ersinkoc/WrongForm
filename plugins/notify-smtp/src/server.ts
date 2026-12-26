import { Mailer } from '@oxog/mailer'
import { v } from '@oxog/vld'
import { defineServer, maxEmailPdfBytes } from '@wrongform/plugin-sdk'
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
const verificationCode = v.strictObject({ code: v.string().regex(/^[0-9]{6}$/u) })
const linkMessage = v.strictObject({ url: linkSchema })
const invitation = v.strictObject({ url: linkSchema, tenantName: v.string().min(1) })
const formLink = v.strictObject({ url: linkSchema, formTitle: v.string().min(1) })
const disabledWebhook = v.strictObject({ url: linkSchema, name: v.string().min(1).max(120) })
const preparedEmail = v.strictObject({
  subject: v.string().min(1).max(512).refine(value => !/[\r\n\0]/u.test(value), 'Expected a single-line subject.'),
  text: v.string().min(1).max(131_072),
  html: v.string().min(1).max(524_288),
})

const pdfPrefix = [0x25, 0x50, 0x44, 0x46, 0x2d]
const preparedPdfSchema = v.strictObject({
  filename: v.string().max(160).regex(/^[a-z0-9][a-z0-9._-]*\.pdf$/iu),
  bytes: v.custom<Uint8Array>(value => value instanceof Uint8Array && value.length <= maxEmailPdfBytes
    && pdfPrefix.every((byte, index) => byte === value[index])),
})

function preparedAttachment(message: NotifyMessage<string>) {
  const receipts = message.attachments?.flatMap(attachment => attachment.pdf ? [attachment.pdf] : []) ?? []
  const dashboard = message.preparedPdf
  if (dashboard !== undefined && (message.template !== 'dashboard-report' || receipts.length > 0) ||
      receipts.length > 0 && (message.template !== 'form-receipt' || receipts.length !== 1)) {
    throw new Error('Invalid prepared PDF attachment')
  }
  const attachment = dashboard ?? receipts[0]
  if (attachment === undefined) return
  const { filename, bytes } = preparedPdfSchema.parse(attachment)
  return [{ filename, content: Buffer.from(bytes), contentType: 'application/pdf', contentDisposition: 'attachment' as const }]
}

function escapeHtml(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#39;')
}

function emailContent(subject: string, intro: string, action: string, url: string) {
  return {
    subject,
    text: `${intro}\n\n${url}`,
    html: `<p>${escapeHtml(intro)}</p><p><a href="${escapeHtml(url)}">${action}</a></p>`,
  }
}

function render(message: NotifyMessage<string>) {
  if (message.template === 'form-receipt' || message.template === 'form-team'
      || message.template === 'export-ready' || message.template === 'dashboard-report' || message.template === 'form-correction' || message.template === 'workflow-approval' || message.template === 'workflow-member' || message.template === 'workflow-digest' || message.template === 'workflow-respondent-status') {
    return preparedEmail.parse(message.content)
  }
  const turkish = message.locale.toLowerCase().split('-')[0] === 'tr'
  if (message.template === 'password-recovery') {
    const { url } = linkMessage.parse(message.data)
    return emailContent(
      turkish ? 'WrongForm parola yenileme bağlantısı' : 'Reset your WrongForm password',
      turkish ? 'Bu bağlantıyı isteği başlattığınız tarayıcıda beş dakika içinde açın.' : 'Open this link within five minutes in the browser that requested it.',
      turkish ? 'Parolayı yenile' : 'Reset password',
      url,
    )
  }
  if (message.template === 'factors-reset') {
    const { url } = linkMessage.parse(message.data)
    return emailContent(
      turkish ? 'WrongForm ikinci adımınız sıfırlandı' : 'Your WrongForm second step was reset',
      turkish ? 'Bir yönetici hesabınızın doğrulama uygulamasını, kurtarma kodlarını ve geçiş anahtarlarını kaldırdı. Giriş yapıp yeni bir ikinci adım kurun. Bunu siz istemediyseniz hemen yöneticinizle görüşün.'
        : 'An administrator removed the authenticator, recovery codes and passkeys from your account. Sign in and set up a new second step. If you did not ask for this, contact your administrator right away.',
      turkish ? 'Giriş yap' : 'Sign in',
      url,
    )
  }
  if (message.template === 'magic-link') {
    const { url } = linkMessage.parse(message.data)
    return emailContent(
      turkish ? 'WrongForm giriş bağlantısı' : 'Your WrongForm sign-in link',
      turkish ? 'WrongForm hesabınıza giriş yapın.' : 'Sign in to your WrongForm account.',
      turkish ? 'Giriş yap' : 'Sign in',
      url,
    )
  }
  if (message.template === 'form-verification-code') {
    const { code } = verificationCode.parse(message.data)
    const intro = turkish ? 'Formdaki iletişim adresinizi doğrulamak için bu kodu kullanın.' : 'Use this code to verify the contact address in your form.'
    return {
      subject: turkish ? 'Form doğrulama kodunuz' : 'Your form verification code',
      text: `${intro}\n\n${code}`,
      html: `<p>${escapeHtml(intro)}</p><p><strong>${code}</strong></p>`,
    }
  }
  if (message.template === 'form-resume') {
    const { url } = linkMessage.parse(message.data)
    return emailContent(
      turkish ? 'Forma devam bağlantınız' : 'Your link to continue the form',
      turkish ? 'Kaydettiğiniz yanıtlara dönmek için bağlantıyı açın.' : 'Open the link to return to your saved answers.',
      turkish ? 'Forma devam et' : 'Continue the form',
      url,
    )
  }
  if (message.template === 'invite') {
    const { url, tenantName } = invitation.parse(message.data)
    return emailContent(
      turkish ? 'WrongForm kuruluş daveti' : 'Your WrongForm invitation',
      turkish ? `${tenantName} kuruluşuna davet edildiniz.` : `You were invited to join ${tenantName}.`,
      turkish ? 'Daveti kabul et' : 'Accept invitation',
      url,
    )
  }
  if (message.template === 'form-link') {
    const { url, formTitle } = formLink.parse(message.data)
    return emailContent(
      turkish ? 'Form bağlantınız' : 'Your form link',
      turkish ? `${formTitle} formunu bu bağlantıdan doldurabilirsiniz.` : `Use this link to fill in ${formTitle}.`,
      turkish ? 'Formu aç' : 'Open form',
      url,
    )
  }
  if (message.template === 'webhook-disabled') {
    const { url, name } = disabledWebhook.parse(message.data)
    return emailContent(
      turkish ? 'Bir webhook durduruldu' : 'A webhook was paused',
      turkish ? `“${name}” uç noktası art arda on teslim tamamlanamadığı için durduruldu.`
        : `The “${name}” endpoint was paused after ten consecutive deliveries failed.`,
      turkish ? 'Webhook ayarları' : 'Open webhook settings',
      url,
    )
  }
  throw new Error('Unsupported notification template')
}

export const smtpChannel: NotifyChannelDef<v.infer<typeof configSchema>, string> = {
  name: 'email', configSchema, recipientSchema: v.email(),
  async send(message, config, { signal }) {
    signal.throwIfAborted()
    try {
      const content = render(message)
      const attachments = preparedAttachment(message)
      const endpoint = new URL(config.url)
      const secure = endpoint.protocol === 'smtps:'
      const mailer = new Mailer({
        host: endpoint.hostname.replace(/^\[|\]$/gu, ''), secure,
        ...(endpoint.port && { port: Number(endpoint.port) }),
        ...(endpoint.username && { auth: { user: decodeURIComponent(endpoint.username), pass: decodeURIComponent(endpoint.password) } }),
        connectionTimeout: 5_000, socketTimeout: 10_000,
      })
      const abort = new Promise<never>((_, reject) => {
        const onAbort = () => reject(signal.reason ?? new Error('SMTP delivery aborted'))
        if (signal.aborted) onAbort()
        else signal.addEventListener('abort', onAbort, { once: true })
      })
      const failure = new Promise<never>((_, reject) => {
        mailer.on('error', () => reject(new Error('SMTP delivery failed')))
      })
      try {
        const result = await Promise.race([mailer.send({ from: config.from, to: message.to, ...content, ...(attachments && { attachments }) }), failure, abort])
        return { providerId: result.messageId }
      } finally { await Promise.race([mailer.close(), failure, abort]).catch(() => {}) }
    } catch {
      signal.throwIfAborted()
      throw new Error('SMTP notification could not be delivered')
    }
  },
}

export default defineServer(ctx => { ctx.notifyChannels.register(smtpChannel) })
