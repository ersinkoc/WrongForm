import type { NotifyChannelDef, NotifyFacade } from '@wrongform/plugin-sdk'
import { WfError } from '../errors.js'

export interface PlatformNotificationChannel {
  readonly name: string
  readonly config: unknown
  readonly signal?: AbortSignal
}

export function createPlatformNotify(selected: PlatformNotificationChannel, getProvider: () => NotifyChannelDef | undefined) {
  const { name, config, signal = new AbortController().signal } = selected

  function requireProvider(channel: string): NotifyChannelDef {
    const provider = channel === name ? getProvider() : undefined
    if (!provider) throw new WfError('plugin.unavailable', 'The platform notification channel is unavailable')
    return provider
  }

  function parseConfig(provider: NotifyChannelDef) {
    const parsed = provider.configSchema.safeParse(config)
    if (!parsed.success) throw new WfError('validation.notification', 'Invalid platform notification configuration')
    return parsed.data
  }

  const notify = Object.freeze<NotifyFacade>({
    async send({ channel = name, locale = 'en', ...message }) {
      signal.throwIfAborted()
      const provider = requireProvider(channel)
      const configuration = parseConfig(provider)
      const recipient = provider.recipientSchema.safeParse(message.to)
      if (!recipient.success) throw new WfError('validation.notification', 'Invalid platform notification recipient')
      return provider.send({ ...message, locale, to: recipient.data }, configuration, { tenantId: null, signal })
    },
  })
  return {
    notify,
    validate() { parseConfig(requireProvider(name)) },
  }
}
