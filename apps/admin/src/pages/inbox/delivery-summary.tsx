import type { NotificationDeliveryStatus } from '@wrongform/sdk'
import { Badge, Button, EmptyState } from '@wrongform/ui'
import { useCallback } from 'react'
import { RequestError, useApi, useResource } from '../../api.js'
import { useMessages } from '../../i18n.js'
import type { Message } from '../../i18n.js'

const label = {
  queued: 'inbox.notificationQueued',
  retry_wait: 'inbox.notificationRetry',
  sent: 'inbox.notificationSent',
  skipped: 'inbox.notificationSkipped',
  dead: 'inbox.notificationFailed',
  finished: 'inbox.notificationFinished',
} as const satisfies Record<NotificationDeliveryStatus, Message>

function DeliveryBadge({ status }: { readonly status: NotificationDeliveryStatus }) {
  const { t } = useMessages()
  return <Badge tone={status === 'sent' ? 'success' : status === 'dead' ? 'danger' : 'neutral'}>{t(label[status])}</Badge>
}

export function DeliverySummary({ id }: { readonly id: string }) {
  const { t } = useMessages()
  const client = useApi()
  const load = useCallback((signal: AbortSignal) => client.submissionNotifications(id, signal), [client, id])
  const [delivery, reload] = useResource(load)
  return <section className="grid gap-3 pt-1">
    <Button className="justify-self-end" variant="secondary" disabled={delivery.kind === 'loading'} onClick={reload}>
      {t('inbox.refreshNotifications')}
    </Button>
    {delivery.kind === 'loading' && <p className="m-0 text-sm text-(--wf-color-muted)" role="status">{t('app.loading')}</p>}
    {delivery.kind === 'error' && <RequestError error={delivery.error} />}
    {delivery.kind === 'ready' && !delivery.value.receipt && !delivery.value.team.length &&
      <EmptyState title={t('inbox.noNotifications')} />}
    {delivery.kind === 'ready' && delivery.value.receipt && <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-(--wf-color-control-border)/65 p-3">
      <h3 className="m-0 text-sm font-semibold">{t('inbox.notificationReceipt')}</h3>
      <DeliveryBadge status={delivery.value.receipt} />
    </div>}
    {delivery.kind === 'ready' && delivery.value.team.length > 0 && <div className="grid gap-2 rounded-xl border border-(--wf-color-control-border)/65 p-3">
      <h3 className="m-0 text-sm font-semibold">{t('inbox.notificationTeam')}</h3>
      <ul className="m-0 flex list-none flex-wrap gap-2 p-0" aria-label={t('inbox.notificationTeam')}>
        {delivery.value.team.map(({ status, count }) => <li key={status} className="flex items-center gap-2 rounded-lg bg-(--wf-color-background) px-2 py-1 text-sm">
          <strong>{count}</strong><DeliveryBadge status={status} />
        </li>)}
      </ul>
    </div>}
  </section>
}
