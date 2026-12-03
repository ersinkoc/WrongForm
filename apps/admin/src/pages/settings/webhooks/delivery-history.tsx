import { WrongformApiError } from '@wrongform/sdk'
import type { WebhookAttempt, WebhookDelivery, WebhookDeliveryDetail } from '@wrongform/sdk'
import { AlertDialog, Badge, Button, Card, EmptyState } from '@wrongform/ui'
import { useCallback, useState } from 'react'
import { RequestError, useAction, useApi, useResource } from '../../../api.js'
import { useMessages } from '../../../i18n.js'
import { PageHeading } from '../../../page-heading.js'
import { Link, navigate, webhookDeliveryPath, webhookEndpointPath, webhookHistoryPath } from '../../../router.js'
import { eventLabels } from './event-labels.js'

const stateLabels = {
  pending: 'webhooks.pending', succeeded: 'webhooks.succeeded', failed: 'webhooks.retryScheduled',
  dead: 'webhooks.dead', cancelled: 'webhooks.cancelled',
} as const
const outcomeLabels = {
  succeeded: 'webhooks.succeeded', http_error: 'webhooks.httpError', network_error: 'webhooks.networkError',
  secret_unavailable: 'webhooks.secretUnavailable',
} as const

function DeliveryBadge({ status }: { readonly status: WebhookDelivery['status'] }) {
  const { t } = useMessages()
  return <Badge tone={status === 'dead' ? 'danger' : status === 'succeeded' ? 'success' : 'neutral'}>{t(stateLabels[status])}</Badge>
}

function DeliveryList({ endpoint, initial, firstCursor }: {
  readonly endpoint: string
  readonly initial: readonly WebhookDelivery[]
  readonly firstCursor: string | null
}) {
  const { t, locale } = useMessages()
  const client = useApi()
  const [items, setItems] = useState(initial)
  const [cursor, setCursor] = useState(firstCursor)
  const { busy, error, run } = useAction()
  const time = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' })
  if (!items.length) return <Card><EmptyState title={t('webhooks.noDeliveries')} /></Card>
  return <div className="grid gap-3">
    <ul className="m-0 list-none overflow-hidden rounded-xl border border-(--wf-color-border) bg-(--wf-color-surface) p-0">
      {items.map(item => <li key={item.id} className="border-b border-(--wf-color-border) last:border-0">
        <Link href={webhookDeliveryPath(endpoint, item.id)} className="group grid min-w-0 items-center gap-2 p-4 text-inherit no-underline hover:bg-(--wf-color-background) focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--wf-color-focus) sm:grid-cols-[minmax(0,1.3fr)_auto_minmax(0,1fr)]">
          <span className="min-w-0 font-semibold group-hover:underline">{t(eventLabels[item.eventType])}</span>
          <span className="justify-self-start"><DeliveryBadge status={item.status} /></span>
          <span className="grid gap-0.5 text-sm text-(--wf-color-muted) sm:justify-items-end">
            <time dateTime={item.createdAt}>{time.format(new Date(item.createdAt))}</time>
            <span>{t('webhooks.attemptCount', { count: item.attemptCount })}</span>
          </span>
        </Link>
      </li>)}
    </ul>
    <RequestError error={error} />
    {cursor && <Button variant="secondary" className="justify-self-start" disabled={busy} onClick={() => void run(async () => {
      const { items, nextCursor } = await client.webhookDeliveries(endpoint, cursor)
      setItems(previous => [...previous, ...items])
      setCursor(nextCursor)
    })}>{t('webhooks.more')}</Button>}
  </div>
}

export function DeliveryHistory({ endpoint }: { readonly endpoint: string }) {
  const { t } = useMessages()
  const client = useApi()
  const query = useCallback((signal: AbortSignal) => client.webhookDeliveries(endpoint, null, signal), [client, endpoint])
  const [list, reload] = useResource(query)
  return <div className="grid w-full max-w-5xl min-w-0 gap-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <PageHeading>{t('webhooks.history')}</PageHeading>
      <div className="flex flex-wrap items-center gap-3">
        <Link href={webhookEndpointPath(endpoint)}>{t('webhooks.endpointSettings')}</Link>
        <Button variant="secondary" disabled={list.kind === 'loading'} onClick={reload}>{t('webhooks.refresh')}</Button>
      </div>
    </div>
    {list.kind === 'loading' && <p role="status">{t('app.loading')}</p>}
    {list.kind === 'error' && <RequestError error={list.error} />}
    {list.kind === 'ready' && <DeliveryList endpoint={endpoint} initial={list.value.items} firstCursor={list.value.nextCursor} />}
  </div>
}

function AttemptList({ attempts }: { readonly attempts: readonly WebhookAttempt[] }) {
  const { t, locale } = useMessages()
  const time = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'medium' })
  return <Card className="grid min-w-0 gap-3">
    <h2 className="m-0 text-lg font-semibold">{t('webhooks.attempts')}</h2>
    {!attempts.length ? <p className="m-0 text-sm text-(--wf-color-muted)">{t('webhooks.noAttempts')}</p>
      : <ol className="m-0 grid min-w-0 list-none gap-2 p-0">
        {attempts.map(item => <li key={item.attempt} className="grid min-w-0 gap-1 border-b border-(--wf-color-border) pb-3 last:border-0 last:pb-0 sm:grid-cols-[minmax(0,1fr)_auto]">
          <div className="grid min-w-0 gap-0.5">
            <strong className="text-sm">{t('webhooks.attemptNumber', { attempt: item.attempt })}</strong>
            <time dateTime={item.startedAt} className="text-sm text-(--wf-color-muted)">{time.format(new Date(item.startedAt))}</time>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-sm sm:justify-end">
            <Badge tone={item.outcome === 'succeeded' ? 'success' : 'danger'}>{t(outcomeLabels[item.outcome])}</Badge>
            {item.statusCode !== null && <span className="font-mono">HTTP {item.statusCode}</span>}
            <span className="text-(--wf-color-muted)">{t('webhooks.elapsed', { duration: item.elapsedMs })}</span>
          </div>
        </li>)}
      </ol>}
  </Card>
}

function Redeliver({ endpoint, id }: { readonly endpoint: string; readonly id: string }) {
  const { t } = useMessages()
  const client = useApi()
  const [open, setOpen] = useState(false)
  const [key] = useState(() => crypto.randomUUID())
  const { busy, error, run } = useAction()
  const changedTarget = error instanceof WrongformApiError && error.code === 'conflict.webhook_delivery_target'
  return <AlertDialog.Root open={open} onOpenChange={setOpen}>
    <AlertDialog.Trigger asChild><Button>{t('webhooks.redeliver')}</Button></AlertDialog.Trigger>
    {open && <AlertDialog.Content className="grid w-full max-w-md gap-3" aria-busy={busy}
      onEscapeKeyDown={event => { if (busy) event.preventDefault() }}>
      <AlertDialog.Title>{t('webhooks.redeliver')}</AlertDialog.Title>
      <AlertDialog.Description>{t('webhooks.redeliverHint')}</AlertDialog.Description>
      {changedTarget ? <p role="alert" className="m-0 text-sm text-(--wf-color-danger)">{t('webhooks.targetChanged')}</p>
        : <RequestError error={error} />}
      <div className="flex flex-wrap justify-end gap-2">
        <AlertDialog.Cancel asChild><Button variant="secondary" disabled={busy}>{t('settings.cancel')}</Button></AlertDialog.Cancel>
        <AlertDialog.Action asChild><Button disabled={busy || changedTarget} onClick={event => {
          event.preventDefault()
          void run(async () => {
            const queued = await client.redeliverWebhook(endpoint, id, key)
            setOpen(false)
            navigate(webhookDeliveryPath(endpoint, queued.id))
          })
        }}>{t('webhooks.queueRedelivery')}</Button></AlertDialog.Action>
      </div>
    </AlertDialog.Content>}
  </AlertDialog.Root>
}

function DeliveryRecord({ endpoint, detail, active }: {
  readonly endpoint: string
  readonly detail: WebhookDeliveryDetail
  readonly active: boolean
}) {
  const { t, locale } = useMessages()
  const { delivery, attempts } = detail
  const canRedeliver = active && delivery.status !== 'pending' && delivery.status !== 'failed'
  const time = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'medium' })
  return <>
    <Card className="grid min-w-0 gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="m-0 text-base font-semibold">{t(eventLabels[delivery.eventType])}</h2>
          <DeliveryBadge status={delivery.status} />
        </div>
        {canRedeliver && <Redeliver endpoint={endpoint} id={delivery.id} />}
      </div>
      <dl className="m-0 grid gap-2 text-sm">
        <div><dt className="text-(--wf-color-muted)">{t('webhooks.eventId')}</dt><dd className="m-0 wrap-anywhere"><code>{delivery.eventId}</code></dd></div>
        {delivery.nextAttemptAt && <div>
          <dt className="text-(--wf-color-muted)">{t('webhooks.nextAttempt')}</dt>
          <dd className="m-0"><time dateTime={delivery.nextAttemptAt}>{time.format(new Date(delivery.nextAttemptAt))}</time></dd>
        </div>}
        {delivery.replayOf && <div>
          <dt className="text-(--wf-color-muted)">{t('webhooks.replaySource')}</dt>
          <dd className="m-0"><Link href={webhookDeliveryPath(endpoint, delivery.replayOf)}>{t('webhooks.openOriginal')}</Link></dd>
        </div>}
      </dl>
    </Card>
    <AttemptList attempts={attempts} />
  </>
}

export function DeliveryDetail({ endpoint, id, active }: { readonly endpoint: string; readonly id: string; readonly active: boolean }) {
  const { t } = useMessages()
  const client = useApi()
  const query = useCallback((signal: AbortSignal) => client.webhookDelivery(endpoint, id, signal), [client, endpoint, id])
  const [detail, reload] = useResource(query)
  return <div className="grid w-full max-w-4xl min-w-0 gap-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <PageHeading>{t('webhooks.deliveryDetails')}</PageHeading>
      <div className="flex flex-wrap items-center gap-3">
        <Link href={webhookHistoryPath(endpoint)}>{t('webhooks.history')}</Link>
        <Button variant="secondary" disabled={detail.kind === 'loading'} onClick={reload}>{t('webhooks.refresh')}</Button>
      </div>
    </div>
    {detail.kind === 'loading' && <p role="status">{t('app.loading')}</p>}
    {detail.kind === 'error' && <RequestError error={detail.error} />}
    {detail.kind === 'ready' && <DeliveryRecord key={id} endpoint={endpoint} detail={detail.value} active={active} />}
  </div>
}
