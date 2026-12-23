import { v } from '@oxog/vld'
import { resolveInstallationPublicUrl } from '@wrongform/kernel'
import type { EventConsumers, WrongformKernelOptions } from '@wrongform/kernel'

const recipient = v.strictObject({ email: v.string(), locale: v.string() })

export function registerFactorResetNotice({ consumers, notify, available, publicUrl }: {
  readonly consumers: EventConsumers
  readonly notify: NonNullable<WrongformKernelOptions['platformNotify']>
  readonly available: () => Promise<boolean>
  readonly publicUrl: string
}) {
  return consumers.registerCore('account.factors_reset', 'send-factor-reset-notice', async (event, { transaction, signal }) => {
    if (event.tenantId !== null || event.subject.type !== 'user') return
    // The administrator was told that email is unavailable, so there is nothing to retry.
    if (!await available()) return
    const [row] = await transaction.query("SELECT email::text AS email, locale FROM core.users WHERE id = $1 AND status = 'active'", [event.subject.id])
    if (!row) return
    const { email, locale } = recipient.parse(row)
    const url = new URL('/admin/login', await resolveInstallationPublicUrl(transaction, new URL(publicUrl)))
    signal.throwIfAborted()
    await notify.send({ to: email, locale, template: 'factors-reset', data: { url: url.href } })
  })
}
