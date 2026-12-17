import type { SubmissionPayment } from '@wrongform/sdk'
import { Badge } from '@wrongform/ui'
import { useMessages } from '../../i18n.js'

const paymentLabels = {
  authorized: 'inbox.paymentAuthorized', captured: 'inbox.paymentCaptured',
  partially_refunded: 'inbox.paymentPartiallyRefunded', refunded: 'inbox.paymentRefunded',
} as const
const refundLabels = {
  reserved: 'inbox.paymentRefundReserved', pending: 'inbox.paymentRefundPending',
  succeeded: 'inbox.paymentRefundSucceeded', failed: 'inbox.paymentRefundFailed',
} as const

export function PaymentPanel({ payment }: { readonly payment: SubmissionPayment }) {
  const { t, locale } = useMessages()
  const money = new Intl.NumberFormat(locale, { style: 'currency', currency: payment.currency, currencyDisplay: 'code' })
  const fractionDigits = money.resolvedOptions().maximumFractionDigits ?? 0
  const divisor = 10n ** BigInt(fractionDigits)
  const fraction = new Intl.NumberFormat(locale, { useGrouping: false, minimumIntegerDigits: Math.max(1, fractionDigits) })
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' })
  function amount(units: number) {
    const minor = BigInt(units)
    return money.formatToParts(minor / divisor).map(part =>
      part.type === 'fraction' ? fraction.format(minor % divisor) : part.value).join('')
  }
  return <section className="grid gap-5">
    <div className="rounded-2xl border border-(--wf-color-border)/60 p-4 sm:p-5">
      <Badge tone={payment.status === 'captured' ? 'success' : 'neutral'}>{t(paymentLabels[payment.status])}</Badge>
      <dl className="m-0 mt-4 grid grid-cols-2 gap-3">
        <div>
          <dt className="text-sm text-(--wf-color-muted)">{t('inbox.paymentAmount')}</dt>
          <dd className="m-0 break-words text-lg font-semibold tabular-nums">{amount(payment.amountMinor)}</dd>
        </div>
        <div>
          <dt className="text-sm text-(--wf-color-muted)">{t('inbox.paymentRefundedTotal')}</dt>
          <dd className="m-0 break-words text-lg font-semibold tabular-nums">{amount(payment.refundedMinor)}</dd>
        </div>
      </dl>
    </div>
    <div className="grid gap-2">
      <h3 className="m-0 text-sm font-semibold">{t('inbox.paymentRefundHistory')}</h3>
      {payment.refunds.length === 0 ? <p className="m-0 text-sm text-(--wf-color-muted)">{t('inbox.paymentNoRefunds')}</p> :
        <ul className="m-0 list-none divide-y divide-(--wf-color-border)/60 rounded-xl border border-(--wf-color-border)/60 p-0">
          {payment.refunds.map(refund => <li key={refund.refundId} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
            <div className="grid gap-0.5">
              <span className="text-sm font-semibold tabular-nums">{amount(refund.amountMinor)}</span>
              <time className="text-xs text-(--wf-color-muted)" dateTime={refund.createdAt}>{date.format(new Date(refund.createdAt))}</time>
            </div>
            <Badge tone={refund.status === 'succeeded' ? 'success' : refund.status === 'failed' ? 'danger' : 'neutral'}>
              {t(refundLabels[refund.status])}
            </Badge>
          </li>)}
        </ul>}
    </div>
  </section>
}
