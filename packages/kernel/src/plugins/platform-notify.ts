import type { NotifyChannelDef, NotifyFacade } from '@wrongform/plugin-sdk'
import { WfError } from '../errors.js'
import type { Registry } from '../registry/registry.js'

export interface PlatformNotificationChannel {
  readonly name: string
  readonly config: unknown
  readonly signal?: AbortSignal
}

export function createPlatformNotify(channels: Pick<Registry<NotifyChannelDef>, 'get'>, selected: PlatformNotificationChannel): NotifyFacade {
  const signal = selected.signal ?? new AbortController().signal
  return Object.freeze<NotifyFacade>({
    async send({ channel = selected.name, locale = 'en', ...message }) {
      signal.throwIfAborted()
      const provider = channel === selected.name ? channels.get(channel) : undefined
      if (!provider) throw new WfError('plugin.unavailable', 'The platform notification channel is unavailable')
      const config = provider.configSchema.safeParse(selected.config)
      const recipient = provider.recipientSchema.safeParse(message.to)
      if (!config.success || !recipient.success) {
        throw new WfError('validation.notification', 'Invalid platform notification configuration or recipient')
      }
      return provider.send({ ...message, locale, to: recipient.data }, config.data, { tenantId: null, signal })
    },
  })
}
