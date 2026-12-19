import { currencyFractionDigits } from '@wrongform/plugin-sdk/client'
import type { RecoverableRespondentPaymentIntent } from '@wrongform/sdk'
import { Button } from '@wrongform/ui'
import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import type { PublishedForm } from './published-form.js'

export function PaymentCheckout({ checkout, locale, t, pending, unconfirmed, send, reviewAnswers }: {
  readonly checkout: Pick<RecoverableRespondentPaymentIntent, 'quote' | 'expiresAt' | 'client'>
  readonly locale: string
  readonly t: PublishedForm['t']
  readonly pending: boolean
  readonly unconfirmed: boolean
  readonly send: () => void
  readonly reviewAnswers: () => void
}) {
  const [opened, setOpened] = useState(false)
  const [expiredDeadline, setExpiredDeadline] = useState<number>()
  const title = useRef<HTMLHeadingElement>(null)
  const link = useRef<HTMLAnchorElement>(null)
  useLayoutEffect(() => { title.current?.focus() }, [])
  const url = checkout.client.kind === 'redirect' ? checkout.client.url : undefined
  const deadline = url ? Date.parse(checkout.expiresAt) : undefined
  const expired = deadline !== undefined && deadline === expiredDeadline
  const expire = useCallback((at: number) => {
    if (document.activeElement === link.current) title.current?.focus()
    setExpiredDeadline(at)
  }, [])
  useLayoutEffect(() => {
    if (deadline === undefined) return
    let timer: number | undefined
    const check = () => {
      window.clearTimeout(timer)
      const remaining = deadline - Date.now()
      if (remaining <= 0) expire(deadline)
      else timer = window.setTimeout(check, Math.min(remaining, 2_147_483_647))
    }
    check()
    document.addEventListener('visibilitychange', check)
    window.addEventListener('pageshow', check)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', check)
      window.removeEventListener('pageshow', check)
    }
  }, [deadline, expire])
  const openUrl = expired ? undefined : url
  const { currency, amountMinor, description, mode } = checkout.quote
  const price = new Intl.NumberFormat(locale, { style: 'currency', currency })
    .format(amountMinor / 10 ** currencyFractionDigits(currency))
  const heading = mode === 'authorize' ? 'payment.authorize' : 'payment.review'
  return <section aria-labelledby="wf-payment-title" aria-busy={pending}
    className="grid gap-5 rounded-2xl border border-(--wf-color-border) bg-(--wf-color-surface) p-5 shadow-sm sm:p-7">
    <div className="flex flex-wrap items-baseline justify-between gap-3">
      <h2 id="wf-payment-title" ref={title} tabIndex={-1} className="m-0 text-xl font-semibold tracking-tight">{t(heading)}</h2>
      <span className="text-2xl font-semibold tabular-nums">{price}</span>
    </div>
    {description && <p className="m-0 text-sm wrap-anywhere">{description}</p>}
    <p role="status" className="m-0 text-sm text-(--wf-color-muted)">
      {t(openUrl ? 'payment.instructions' : expired ? 'payment.expired' : 'payment.recovered')}
    </p>
    {unconfirmed && <p role="alert" className="m-0 text-sm text-(--wf-color-danger)">
      {t(openUrl ? 'payment.unconfirmed' : 'payment.unconfirmedAfterExpiry')}
    </p>}
    <div className="flex flex-wrap items-center gap-2">
      {openUrl && <a ref={link} href={openUrl} target="_blank" rel="noopener noreferrer"
        className="inline-flex min-h-10 items-center rounded-lg bg-(--wf-color-primary) px-4 py-2 text-sm font-medium text-(--wf-color-primary-contrast) no-underline hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--wf-color-primary)"
        onClick={event => {
          if (deadline !== undefined && deadline <= Date.now()) {
            event.preventDefault()
            expire(deadline)
          } else {
            setOpened(true)
          }
        }}>{t('payment.open')}</a>}
      <Button variant={openUrl ? 'secondary' : 'primary'} type="button" disabled={pending} onClick={send}>
        {t(pending ? 'submit.sending' : 'payment.send')}
      </Button>
      {url && !opened && <Button variant="ghost" type="button" disabled={pending} onClick={reviewAnswers}>{t('payment.back')}</Button>}
    </div>
  </section>
}
