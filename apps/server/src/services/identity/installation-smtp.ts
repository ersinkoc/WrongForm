import { v } from '@oxog/vld'
import { WfError } from '@wrongform/kernel'
import type { SecretStore } from '@wrongform/kernel'

export const smtpPluginId = 'notify-smtp'
export const smtpChannelName = `${smtpPluginId}/email`
const secretAddress = { tenantId: null, owner: smtpPluginId, name: 'installation-settings' } as const

export const installationSmtpSchema = v.strictObject({ url: v.string(), from: v.string() })

export function createInstallationSmtp(store: Pick<SecretStore, 'get' | 'putWithin'>) {
  return {
    async resolveConfig(): Promise<unknown> {
      const value = await store.get(secretAddress)
      if (value === null) return undefined
      try {
        return JSON.parse(value) as unknown
      } catch {
        throw new WfError('db.installation_smtp_invalid', 'Stored installation SMTP settings are invalid')
      }
    },
    toSecret(settings: v.infer<typeof installationSmtpSchema>) {
      return { store, owner: secretAddress.owner, name: secretAddress.name, value: JSON.stringify(settings) }
    },
  }
}
