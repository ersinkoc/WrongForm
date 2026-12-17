import { v } from '@oxog/vld'
import { tenantSmtpRelaySchema, WfError } from '@wrongform/kernel'
import type { SecretStore, SqlExecutor, WrongformKernel, WrongformKernelOptions } from '@wrongform/kernel'
import { smtpChannelName, smtpPluginId } from '../identity/installation-smtp.js'

type Notify = NonNullable<WrongformKernelOptions['platformNotify']>
type Provider = NonNullable<ReturnType<WrongformKernel['registries']['notifyChannels']['get']>>
type Message = Parameters<Notify['send']>[0]
type FormEmailScope = {
  readonly transaction: SqlExecutor
  readonly tenantId: string
  readonly signal: AbortSignal
}
export type FormEmailSender = (scope: FormEmailScope, message: Message) => Promise<void>

export const smtpOverrideSchema = v.strictObject({
  relay: tenantSmtpRelaySchema,
  from: v.string().trim().min(1).max(320).refine(value => !/[\r\n\0]/u.test(value), 'Expected an SMTP sender.'),
  username: v.string().trim().min(1).max(254).exactOptional(),
})
export const smtpChoiceSchema = v.object({ smtp: smtpOverrideSchema.exactOptional() })
const smtpCredentialSchema = v.strictObject({ relay: v.string(), username: v.string(), password: v.string().min(1) })
const passwordAddress = (tenantId: string) => ({ tenantId, owner: smtpPluginId, name: 'smtp-password' })
type SmtpOverride = v.infer<typeof smtpOverrideSchema>

function relayKey(endpoint: string) {
  const url = new URL(endpoint)
  const port = url.port || (url.protocol === 'smtps:' ? '465' : '587')
  return `${url.protocol}//${url.hostname.toLowerCase()}:${port}`
}

export function createSmtpRelayPolicy(tenantRelays: readonly string[], platformRelay: () => Promise<string | undefined>) {
  const approved = new Set(tenantRelays.map(relayKey))
  return async (relay: string) => {
    const key = relayKey(relay)
    if (approved.has(key)) return
    const fallback = await platformRelay()
    if (!fallback || relayKey(fallback) !== key) throw new WfError('validation.notification_relay', 'The SMTP relay is not approved by the installation')
  }
}

export async function readSmtpPassword(tx: SqlExecutor, tenantId: string, smtp: SmtpOverride, secrets?: Pick<SecretStore, 'getWithin'>) {
  if (!smtp.username) return
  const raw = await secrets?.getWithin(tx, passwordAddress(tenantId))
  if (!raw) return
  let value: unknown
  try { value = JSON.parse(raw) } catch { return }
  const credential = smtpCredentialSchema.safeParse(value).data
  return credential?.relay === relayKey(smtp.relay) && credential.username === smtp.username ? credential.password : undefined
}

export function storeSmtpPassword(tx: SqlExecutor, tenantId: string, smtp: SmtpOverride & { readonly username: string },
  password: string, secrets: Pick<SecretStore, 'putWithin'>) {
  return secrets.putWithin(tx, passwordAddress(tenantId), JSON.stringify({ relay: relayKey(smtp.relay), username: smtp.username, password }))
}

export function createFormEmailSender({ provider, secrets, platform, platformAvailable, requireRelay }: {
  readonly provider: () => Provider | undefined
  readonly secrets?: Pick<SecretStore, 'getWithin'>
  readonly platform?: Notify
  readonly platformAvailable?: () => Promise<boolean>
  readonly requireRelay: ReturnType<typeof createSmtpRelayPolicy>
}) {
  const unavailable = () => new WfError('plugin.unavailable', 'Form email delivery is not configured')

  async function resolveTenantSmtp(transaction: SqlExecutor, tenantId: string) {
    const [row] = await transaction.query(`
      SELECT preference.config FROM core.tenant_plugins preference
      JOIN core.effective_tenant_plugins($1) enabled ON enabled.plugin_id = preference.plugin_id
      WHERE preference.tenant_id = $1 AND preference.plugin_id = $2 AND preference.enabled
    `, [tenantId, smtpPluginId])
    const current = smtpChoiceSchema.safeParse(row?.config ?? {})
    if (!current.success) throw new WfError('validation.notification', 'Invalid tenant SMTP settings')
    const smtp = current.data.smtp
    if (!smtp) return

    const endpoint = new URL(smtp.relay)
    await requireRelay(smtp.relay)
    const channel = provider()
    if (!channel) throw unavailable()
    if (smtp.username !== undefined) {
      if (endpoint.protocol !== 'smtps:') throw new WfError('validation.notification', 'SMTP credentials require SMTPS')
      const password = await readSmtpPassword(transaction, tenantId, smtp, secrets)
      if (!password) throw new WfError('validation.notification', 'The tenant SMTP password is missing')
      endpoint.username = encodeURIComponent(smtp.username)
      endpoint.password = encodeURIComponent(password)
    }
    const config = channel.configSchema.safeParse({ url: endpoint.href, from: smtp.from })
    if (!config.success) throw new WfError('validation.notification', 'Invalid SMTP delivery configuration')
    return { channel, config: config.data }
  }

  const send: FormEmailSender = async ({ transaction, tenantId, signal }, message) => {
    const smtp = await resolveTenantSmtp(transaction, tenantId)
    signal.throwIfAborted()
    if (!smtp) {
      if (!platform) throw unavailable()
      await platform.send(message)
      return
    }
    const { channel, config } = smtp
    const { channel: requestedChannel = smtpChannelName, locale = 'en', ...content } = message
    if (requestedChannel !== smtpChannelName) throw unavailable()
    const recipient = channel.recipientSchema.safeParse(message.to)
    if (!recipient.success) throw new WfError('validation.notification', 'Invalid SMTP recipient')
    await channel.send({ ...content, locale, to: recipient.data }, config, { tenantId, signal })
  }

  return Object.assign(send, {
    async available(transaction: SqlExecutor, tenantId: string) {
      try {
        return !!await resolveTenantSmtp(transaction, tenantId) || (!!platform && (await platformAvailable?.() ?? true))
      } catch (error) {
        if (error instanceof WfError && ['plugin.unavailable', 'validation.notification', 'validation.notification_relay'].includes(error.code)) return false
        throw error
      }
    },
  })
}
