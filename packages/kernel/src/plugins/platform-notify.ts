import type { NotifyChannelDef, NotifyFacade } from '@wrongform/plugin-sdk'
import { WfError } from '../errors.js'

export type PlatformNotificationChannel = {
  readonly name: string
  readonly signal?: AbortSignal
} & (
  | { readonly config: unknown; readonly resolveConfig?: never }
  | { readonly resolveConfig: () => Promise<unknown>; readonly config?: never }
)

export function createPlatformNotify(selected: PlatformNotificationChannel, getProvider: () => NotifyChannelDef | undefined) {
  const { name, resolveConfig, signal = new AbortController().signal } = selected
  const unavailable = () => new WfError('plugin.unavailable', 'The platform notification channel is unavailable')

  function requireProvider(): NotifyChannelDef {
    const provider = getProvider()
    if (!provider) throw unavailable()
    return provider
  }

  function parseConfig(provider: NotifyChannelDef, config: unknown) {
    const parsed = provider.configSchema.safeParse(config)
    if (!parsed.success) throw new WfError('validation.notification', 'Invalid platform notification configuration')
    return parsed.data
  }

  const notify = Object.freeze<NotifyFacade>({
    async send({ channel = name, locale = 'en', ...message }) {
      signal.throwIfAborted()
      if (channel !== name) throw unavailable()
      const config = resolveConfig ? await resolveConfig() : selected.config
      signal.throwIfAborted()
      if (resolveConfig && config === undefined) throw unavailable()
      const provider = requireProvider()
      const configuration = parseConfig(provider, config)
      const recipient = provider.recipientSchema.safeParse(message.to)
      if (!recipient.success) throw new WfError('validation.notification', 'Invalid platform notification recipient')
      return provider.send({ ...message, locale, to: recipient.data }, configuration, { tenantId: null, signal })
    },
  })
  return {
    notify,
    async available() {
      if (signal.aborted) return false
      const config = resolveConfig ? await resolveConfig() : selected.config
      return !signal.aborted && (!resolveConfig || config !== undefined)
        && getProvider()?.configSchema.safeParse(config).success === true
    },
    validate() {
      const provider = requireProvider()
      if (!resolveConfig) parseConfig(provider, selected.config)
    },
  }
}
