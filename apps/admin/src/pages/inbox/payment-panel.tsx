import { WrongformApiError, type InboxPaymentStatus, type SubmissionPayment } from '@wrongform/sdk'
import { Badge, Button, Dialog, Field, Input, Select } from '@wrongform/ui'
import { useRef, useState } from 'react'
import { RequestError, useAction, useApi, useCreationKey } from '../../api.js'
import { useMessages } from '../../i18n.js'

export const paymentLabels = {
  none: 'inbox.paymentNone',
  authorized: 'inbox.paymentAuthorized', captured: 'inbox.paymentCaptured',
  partially_refunded: 'inbox.paymentPartiallyRefunded', refunded: 'inbox.paymentRefunded',
} as const

export function PaymentStatusBadge({ status }: { readonly status: InboxPaymentStatus }) {
  const { t } = useMessages()
  return <Badge tone={status === 'captured' ? 'success' : 'neutral'}>{t(paymentLabels[status])}</Badge>
}
const refundLabels = {
  reserved: 'inbox.paymentRefundReserved', pending: 'inbox.paymentRefundPending',
  succeeded: 'inbox.paymentRefundSucceeded', failed: 'inbox.paymentRefundFailed',
} as const

export function PaymentPanel({ id, payment, canRefund, onReload }: {
  readonly id: string
  readonly payment: SubmissionPayment
  readonly canRefund: boolean
  readonly onReload: () => void
}) {
  const { t, locale } = useMessages()
  const [dialog, setDialog] = useState(false)
  const attempted = useRef(false)
  const client = useApi()
  const check = useAction()
  const money = new Intl.NumberFormat(locale, { style: 'currency', currency: payment.currency, currencyDisplay: 'code' })
  const fractionDigits = money.resolvedOptions().maximumFractionDigits ?? 0
  const divisor = 10n ** BigInt(fractionDigits)
  const fraction = new Intl.NumberFormat(locale, { useGrouping: false, minimumIntegerDigits: Math.max(1, fractionDigits) })
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' })
  const remaining = payment.amountMinor - payment.refundedMinor
  const unsettled = payment.refunds.some(refund => refund.status === 'reserved' || refund.status === 'pending')
  const canStart = canRefund && remaining > 0 && !unsettled &&
    (payment.status === 'captured' || payment.status === 'partially_refunded')
  function amount(units: number) {
    const minor = BigInt(units)
    return money.formatToParts(minor / divisor).map(part =>
      part.type === 'fraction' ? fraction.format(minor % divisor) : part.value).join('')
  }
  return <section className="grid gap-5">
    <div className="rounded-2xl border border-(--wf-color-control-border)/60 p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <PaymentStatusBadge status={payment.status} />
        <div className="flex flex-wrap gap-2">
          {canRefund && <Button variant="ghost" disabled={check.busy} onClick={onReload}>{t('inbox.paymentRefreshResponse')}</Button>}
          {canStart && <Dialog.Root open={dialog} onOpenChange={open => {
            setDialog(open)
            if (!open && attempted.current) onReload()
            attempted.current = false
          }}>
            <Dialog.Trigger asChild><Button variant="secondary">{t('inbox.paymentStartRefund')}</Button></Dialog.Trigger>
            {dialog && <RefundDialog id={id} currency={payment.currency} amount={amount} remaining={remaining}
              fractionDigits={fractionDigits} onStarted={() => { attempted.current = true }}
              onApplied={() => { setDialog(false); onReload() }} />}
          </Dialog.Root>}
        </div>
      </div>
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
        <ul className="m-0 list-none divide-y divide-(--wf-color-control-border)/60 rounded-xl border border-(--wf-color-control-border)/60 p-0">
          {payment.refunds.map(refund => <li key={refund.refundId} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
            <div className="grid gap-0.5">
              <span className="text-sm font-semibold tabular-nums">{amount(refund.amountMinor)}</span>
              <time className="text-xs text-(--wf-color-muted)" dateTime={refund.createdAt}>{date.format(new Date(refund.createdAt))}</time>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={refund.status === 'succeeded' ? 'success' : refund.status === 'failed' ? 'danger' : 'neutral'}>
                {t(refundLabels[refund.status])}
              </Badge>
              {canRefund && (refund.status === 'pending' || refund.canCheck) && <Button variant="secondary" disabled={check.busy}
                onClick={() => void check.run(async () => { await client.refreshSubmissionRefund(id, refund.refundId); onReload() })}>
                {t('inbox.paymentCheckRefund')}
              </Button>}
            </div>
          </li>)}
        </ul>}
      <RequestError error={check.error} />
    </div>
  </section>
}

function RefundDialog({ id, currency, remaining, fractionDigits, amount, onStarted, onApplied }: {
  readonly id: string
  readonly currency: string
  readonly remaining: number
  readonly fractionDigits: number
  readonly amount: (units: number) => string
  readonly onStarted: () => void
  readonly onApplied: () => void
}) {
  const { t, locale } = useMessages()
  const client = useApi()
  const action = useAction()
  const keyFor = useCreationKey()
  const [mode, setMode] = useState('full')
  const [draft, setDraft] = useState('')
  const separator = new Intl.NumberFormat(locale).formatToParts(1.1).find(part => part.type === 'decimal')?.value ?? '.'
  const [whole = '', fractional = '', ...extra] = draft.trim().split(separator)
  const parsed = /^[0-9]+$/u.test(whole) && /^[0-9]*$/u.test(fractional) && fractional.length <= fractionDigits && !extra.length
    ? Number(whole + fractional.padEnd(fractionDigits, '0')) : 0
  const units = mode === 'full' ? remaining : parsed
  const valid = Number.isSafeInteger(units) && units > 0 && units <= remaining
  const changed = action.error instanceof WrongformApiError && action.error.code === 'conflict.refund_amount'
  return <Dialog.Content className="grid gap-4"
    onEscapeKeyDown={event => { if (action.busy) event.preventDefault() }}
    onPointerDownOutside={event => { if (action.busy) event.preventDefault() }}>
    <Dialog.Title>{t('inbox.paymentStartRefund')}</Dialog.Title>
    <Dialog.Description>{t('inbox.paymentRefundDialogHelp')}</Dialog.Description>
    <form className="grid gap-3" aria-busy={action.busy} onSubmit={event => {
      event.preventDefault()
      if (valid && !changed) void action.run(async () => {
        onStarted()
        await client.refundSubmissionPayment(id, units, keyFor(units))
        onApplied()
      })
    }}>
      <Field label={t('inbox.paymentAmount')}>{control => <Select triggerProps={control} disabled={action.busy || Boolean(action.error)} value={mode}
        onValueChange={setMode} options={[{ value: 'full', label: t('inbox.paymentRefundFull') }, { value: 'partial', label: t('inbox.paymentRefundPartial') }]} />}</Field>
      {mode === 'partial' && <Field label={t('inbox.paymentRefundAmount', { currency })} required>{control =>
        <Input {...control} inputMode={fractionDigits === 0 ? 'numeric' : 'decimal'} autoComplete="off" maxLength={24}
          disabled={action.busy || Boolean(action.error)} value={draft} onChange={event => setDraft(event.target.value)} />
      }</Field>}
      <p className="m-0 text-sm text-(--wf-color-muted)">{t('inbox.paymentRefundBound', { amount: amount(remaining) })}</p>
      {changed ? <p role="alert" className="m-0 text-sm text-(--wf-color-danger)">{t('inbox.paymentRefundChanged')}</p> : <RequestError error={action.error} />}
      <div className="flex flex-wrap justify-end gap-2">
        <Dialog.Close asChild><Button variant="secondary" disabled={action.busy}>{t('settings.cancel')}</Button></Dialog.Close>
        <Button type="submit" disabled={!valid || changed || action.busy}>{valid ? t('inbox.paymentConfirmRefund', { amount: amount(units) }) : t('inbox.paymentStartRefund')}</Button>
      </div>
    </form>
  </Dialog.Content>
}
