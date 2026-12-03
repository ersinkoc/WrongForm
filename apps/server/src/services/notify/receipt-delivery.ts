import { v } from '@oxog/vld'
import { nodesInScope } from '@wrongform/builder-core'
import type { FormSchema } from '@wrongform/builder-core'
import { WfError } from '@wrongform/kernel'
import type { EventConsumers, WrongformKernelOptions } from '@wrongform/kernel'
import type { createFormEmailRenderer } from './form-email.js'
import { loadSubmissionNotification, notificationAnswers } from './notification-source.js'

const email = v.email()

function emailFieldValue(schema: FormSchema, values: Readonly<Record<string, unknown>>, field: string) {
  for (const published of nodesInScope(schema.nodes, schema.pages.flatMap(page => page.children))) {
    if (published.kind === 'field' && published.key === field && published.type === 'core-fields/email') {
      return Object.hasOwn(values, field) ? values[field] : undefined
    }
  }
}

export function registerSubmissionReceiptDelivery({ consumers, notify, render }: {
  readonly consumers: EventConsumers
  readonly notify?: NonNullable<WrongformKernelOptions['platformNotify']>
  readonly render: Awaited<ReturnType<typeof createFormEmailRenderer>>
}) {
  return consumers.registerCore('submission.created', 'send-submission-receipt', async (event, { transaction, signal }) => {
    if (!event.tenantId || event.subject.type !== 'submission') return
    const stored = await loadSubmissionNotification(transaction, event.tenantId, event.subject.id, event.data)
    if (!stored) return
    const { schema, values, brand } = stored
    const receipt = schema.settings.notifications?.respondentReceipt
    if (!receipt?.enabled) return
    const recipient = receipt.emailKey === undefined ? stored.respondentEmail : emailFieldValue(schema, values, receipt.emailKey)
    const address = email.safeParse(recipient).data
    if (!address) {
      await transaction.emit('core.notify_receipt_completed', { outcome: 'skipped' }, { subject: event.subject })
      return
    }
    if (stored.tenantStatus !== 'active') throw new WfError('tenant.suspended', 'The tenant is suspended')
    if (!notify) throw new WfError('plugin.unavailable', 'Form receipt delivery is not configured')

    const locale = stored.locale ?? schema.settings.defaultLocale
    const verified = stored.verifiedEmail?.toLowerCase() === address.toLowerCase()
    const answers = receipt.includeAnswers && verified ? notificationAnswers(schema, values, locale) : []
    const content = render({ template: 'form-receipt', formTitle: stored.formTitle, number: stored.number, locale, brand, answers })
    signal.throwIfAborted()
    await notify.send({ template: 'form-receipt', locale, to: address, data: {}, content })
    await transaction.emit('core.notify_receipt_completed', { outcome: 'sent' }, { subject: event.subject })
  })
}
