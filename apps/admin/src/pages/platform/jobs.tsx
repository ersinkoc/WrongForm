import { Badge, Button, Card, Tabs } from '@wrongform/ui'
import type { PlatformDelivery, PlatformQueue } from '@wrongform/sdk'
import { useState } from 'react'
import { RequestError, useAction, useApi, useResource } from '../../api.js'
import { useMessages } from '../../i18n.js'
import { PagedTable } from '../paged-table.js'
import { SettingsDialog } from '../settings/settings-form.js'
import styles from '../../app.module.css'
import operations from './operations.module.css'
import { PageHeading } from '../../page-heading.js'

const checks = ['postgres', 'migrations', 'criticalPlugins'] as const
const counters = ['queued', 'deferred', 'blocked', 'ready', 'active', 'failed', 'total'] as const

function Readiness({ status }: { readonly status: 'ready' | 'not_ready' }) {
  const { t } = useMessages()
  return <Badge tone={status === 'ready' ? 'success' : 'danger'}>
    {t(status === 'ready' ? 'platformHealth.ready' : 'platformHealth.notReady')}
  </Badge>
}

function SystemHealth() {
  const client = useApi()
  const { t } = useMessages()
  const [health, reload] = useResource(client.platformHealth)
  return <Card className={operations.health}>
    <section aria-labelledby="platform-health" className={operations.section}>
      <div className={styles.pageHeading}>
        <h2 id="platform-health">{t('platformHealth.title')}</h2>
        <Button variant="secondary" disabled={health.kind === 'loading'} onClick={reload}>{t('platformHealth.refresh')}</Button>
      </div>
      {health.kind === 'loading' && <p role="status">{t('app.loading')}</p>}
      {health.kind === 'error' && <RequestError error={health.error} />}
      {health.kind === 'ready' && <dl className={styles.details}>
        <div><dt>{t('platformHealth.overall')}</dt><dd><Readiness status={health.value.status} /></dd></div>
        {checks.map(check => <div key={check}><dt>{t(`platformHealth.${check}`)}</dt><dd><Readiness status={health.value.checks[check]} /></dd></div>)}
      </dl>}
    </section>
  </Card>
}

function QueueList() {
  const client = useApi()
  const { t, formatNumber } = useMessages()
  const [generation, refresh] = useState(0)
  return <PagedTable heading="h2" key={generation} title={t('platformJobs.queueStatus')} empty={t('platformJobs.noQueues')}
    action={<Button variant="secondary" onClick={() => refresh(value => value + 1)}>{t('platformJobs.refreshQueues')}</Button>}
    load={client.platformQueues} columns={[
      { id: 'name', header: t('settings.name'), rowHeader: true, cell: queue => <code>{queue.id}</code> },
      { id: 'status', header: t('platform.status'), cell: queue => <Badge>{t(queue.paused ? 'platformJobs.paused' : 'platformJobs.running')}</Badge> },
      ...counters.map(counter => ({ id: counter, header: t(`platformJobs.${counter}`),
        cell: (queue: PlatformQueue) => formatNumber(queue[counter]) })),
    ]} />
}

function RetryDelivery({ delivery, close, complete }: {
  readonly delivery: PlatformDelivery; readonly close: () => void; readonly complete: () => void
}) {
  const client = useApi()
  const { t } = useMessages()
  const { busy, error, run } = useAction()
  return <SettingsDialog title={t('platformJobs.retryDelivery')} close={close}>
    <p>{t('platformJobs.retryHelp')}</p>
    <code>{delivery.id}</code>
    <RequestError error={error} />
    <Button disabled={busy} onClick={() => void run(async () => {
      await client.retryPlatformDelivery(delivery.id)
      complete()
    })}>{t('platformJobs.retryDelivery')}</Button>
  </SettingsDialog>
}

function DeliveryList() {
  const client = useApi()
  const { t, formatNumber } = useMessages()
  const [selected, select] = useState<PlatformDelivery | null>(null)
  const [generation, refresh] = useState(0)
  const [scheduled, setScheduled] = useState(false)
  const reload = () => refresh(value => value + 1)
  return <>
    <PagedTable heading="h2" key={generation} title={t('platformJobs.deliveryStatus')} empty={t('platformJobs.noDeliveries')}
      action={<Button variant="secondary" onClick={() => { setScheduled(false); reload() }}>{t('platformJobs.refreshDeliveries')}</Button>}
      load={client.platformDeliveries} columns={[
        { id: 'id', header: t('platformJobs.deliveryId'), rowHeader: true, cell: delivery => <code>{delivery.id}</code> },
        { id: 'event', header: t('platformJobs.eventId'), cell: delivery => <code>{delivery.eventId}</code> },
        { id: 'scope', header: t('platform.name'), cell: delivery => delivery.tenantId ? <code>{delivery.tenantId}</code> : t('platformPlugins.platform') },
        { id: 'consumer', header: t('platformJobs.consumer'), cell: delivery => <code>{delivery.consumer}</code> },
        { id: 'attempt', header: t('platformJobs.attempt'), cell: delivery => formatNumber(delivery.attempt) },
        { id: 'action', header: t('settings.action'), cell: delivery => <Button variant="secondary" onClick={() => select(delivery)}
          aria-label={`${t('platformJobs.retry')} · ${delivery.id}`}>{t('platformJobs.retry')}</Button> },
      ]} />
    {scheduled && <p role="status">{t('platformJobs.scheduled')}</p>}
    {selected && <RetryDelivery delivery={selected} close={() => select(null)} complete={() => {
      select(null)
      setScheduled(true)
      reload()
    }} />}
  </>
}

export default function PlatformJobs() {
  const { t } = useMessages()
  return <>
    <PageHeading>{t('navigation.platformJobs')}</PageHeading>
    <SystemHealth />
    <Tabs.Root className={operations.tabs} defaultValue="queues">
      <Tabs.List aria-label={t('navigation.platformJobs')}>
        <Tabs.Trigger value="queues">{t('platformJobs.queues')}</Tabs.Trigger>
        <Tabs.Trigger value="dead">{t('platformJobs.deliveries')}</Tabs.Trigger>
      </Tabs.List>
      <Tabs.Content value="queues" className={operations.tab}><QueueList /></Tabs.Content>
      <Tabs.Content value="dead" className={operations.tab}><DeliveryList /></Tabs.Content>
    </Tabs.Root>
  </>
}
