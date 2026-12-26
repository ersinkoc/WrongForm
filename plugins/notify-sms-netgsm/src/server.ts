import { v } from '@oxog/vld'
import { defineServer } from '@wrongform/plugin-sdk'
import type { NotifyChannelDef, NotifyMessage, PluginLogger, PluginNetContext } from '@wrongform/plugin-sdk'

const origin = 'https://ext-api.netgsm.com.tr'
const recipientSchema = v.string().regex(/^(?:\+90[0-9]{10}|\+(?!90)[1-9][0-9]{8,14})$/u)
const domesticMobile = /^\+905[0-9]{9}$/u
const configuration = v.strictObject({
  username: v.string().min(1).max(255), password: v.string().min(1).max(255),
  sender: v.string().min(1).max(35).refine(value => value.trim().length > 0),
  enterpriseOtp: v.boolean().default(false),
})
type Configuration = v.infer<typeof configuration>
const text = v.strictObject({ text: v.string().min(1).max(390).refine(value => value.trim().length > 0) })
const otp = v.strictObject({ code: v.string().regex(/^[0-9]{6}$/u) })
const tokenReply = v.object({ token_type: v.literal('Bearer'), access_token: v.string().max(8192).regex(/^[a-z0-9._~+/-]+=*$/iu),
  expires_in: v.number().int().positive().max(Number.MAX_SAFE_INTEGER) })
const jobId = v.string().regex(/^[a-z0-9_-]{1,64}$/iu)
const otpAccepted = v.object({ jobId })
const messageAccepted = v.object({ jobId, status: v.literal('QUEUED'), accepted: v.literal(1), rejected: v.literal(0) })

interface Token { readonly value: string; readonly refreshAt: number }
interface Account {
  readonly username: string
  readonly password: string
  token?: Token | undefined
  pending?: Promise<Token> | undefined
}

function prepare({ template, locale, data, to }: NotifyMessage<string>, { sender }: Configuration) {
  if (template === 'form-verification-code') {
    const code = otp.safeParse(data).data?.code
    if (!code || !domesticMobile.test(to)) return
    const turkish = locale.toLowerCase().split('-')[0] === 'tr'
    return { otp: true, path: '/sms/v3/send/otp', body: { sender, recipient: to,
      text: turkish ? `WrongForm dogrulama kodunuz: ${code}` : `Your WrongForm verification code: ${code}` } }
  }
  if (template !== 'sms-notification') return
  const content = text.safeParse(data).data
  if (content) return { otp: false, path: '/sms/v3/send', body: { sender, encoding: 'UNICODE',
    messages: [{ recipient: to, text: content.text }] } }
}

export function createNetgsmSms(net: PluginNetContext, log: Pick<PluginLogger, 'warn'>): NotifyChannelDef<Configuration, string> {
  const accounts = new Map<string, Account>()
  const maxAccounts = 16
  function failure(phase: 'token' | 'send', reason: 'network' | 'provider_rejected' | 'invalid_response', status?: number): Error {
    const message = 'Netgsm SMS could not be accepted'
    log.warn({ phase, reason, ...(status !== undefined && { status }) }, message)
    return new Error(message)
  }

  async function post(phase: 'token' | 'send', path: string, body: object, headers?: Record<string, string>, signal?: AbortSignal) {
    try {
      return await net.fetch(origin + path, { method: 'POST', redirect: 'error', ...(signal && { signal }),
        headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...headers }, body: JSON.stringify(body) })
    } catch {
      signal?.throwIfAborted()
      throw failure(phase, 'network')
    }
  }

  async function requestToken({ username, password }: Account): Promise<Token> {
    const requestedAt = Date.now()
    const response = await post('token', '/auth/v3/token', { username, password, scope: 'sms:send' })
    if (response.status !== 200) {
      await response.body?.cancel().catch(() => {})
      throw failure('token', 'provider_rejected', response.status)
    }
    const result = tokenReply.safeParse(await response.json().catch(() => undefined))
    if (!result.success) throw failure('token', 'invalid_response', response.status)
    return { value: result.data.access_token, refreshAt: requestedAt + Math.max(0, Math.min(86_400, result.data.expires_in) - 30) * 1_000 }
  }

  function accessToken(account: Account): Promise<Token> {
    if (account.token && account.token.refreshAt > Date.now()) return Promise.resolve(account.token)
    if (!account.pending) {
      account.pending = requestToken(account).then(token => {
        account.token = token
        return token
      }).finally(() => { account.pending = undefined })
    }
    return account.pending
  }

  return {
    name: 'sms', configSchema: configuration, recipientSchema,
    async send(message, config, { signal }) {
      signal.throwIfAborted()
      const request = prepare(message, config)
      if (!request) throw new Error('Invalid SMS request')
      const key = `${config.username}\0${config.password}`
      let account = accounts.get(key)
      if (!account) {
        account = { username: config.username, password: config.password }
        if (accounts.size >= maxAccounts) {
          const oldest = accounts.keys().next().value
          if (oldest !== undefined) accounts.delete(oldest)
        }
        accounts.set(key, account)
      }
      const token = await new Promise<Token>((resolve, reject) => {
        const onAbort = () => reject(signal.reason ?? new Error('SMS request aborted'))
        if (signal.aborted) { onAbort(); return }
        signal.addEventListener('abort', onAbort, { once: true })
        accessToken(account).then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort))
      })
      signal.throwIfAborted()
      const response = await post('send', request.path, request.body, {
        Authorization: 'Bearer ' + token.value, ...(request.otp && config.enterpriseOtp && { 'x-client': 'enterprise' }),
      }, signal)
      if (response.status !== 202) {
        if (response.status === 401 && account.token === token) account.token = undefined
        await response.body?.cancel().catch(() => {})
        throw failure('send', 'provider_rejected', response.status)
      }
      const result = (request.otp ? otpAccepted : messageAccepted).safeParse(await response.json().catch(() => undefined))
      if (!result.success) throw failure('send', 'invalid_response', response.status)
      return { providerId: result.data.jobId }
    },
  }
}

export default defineServer(ctx => { ctx.notifyChannels.register(createNetgsmSms(ctx.net, ctx.log)) })
