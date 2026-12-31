import { Badge, Button, Card, Tabs } from '@wrongform/ui'
import type { PlatformDelivery, PlatformQueue } from '@wrongform/sdk'
import { useMemo, useState } from 'react'
import { RequestError, useAction, useApi, useResource } from '../../api.js'
import { useMessages } from '../../i18n.js'
import { everyPage, ListFilter, PagedTable } from '../paged-table.js'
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

function AuditChecks() {
  const client = useApi()
  const { t, locale, formatNumber } = useMessages()
  const [report, refresh] = useResource(client.platformAuditChecks)
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' })
  return <Card className={operations.health}>
    <section className={operations.section} aria-labelledby="audit-checks">
      <div className={styles.pageHeading}>
        <h2 id="audit-checks">{t('platformAudit.title')}</h2>
        <Button variant="secondary" disabled={report.kind === 'loading'} onClick={refresh}>{t('platformAudit.refresh')}</Button>
      </div>
      {report.kind === 'loading' && <p role="status">{t('app.loading')}</p>}
      {report.kind === 'error' && <RequestError error={report.error} />}
      {report.kind === 'ready' && (report.value.checkedAt ? <>
        <dl className={styles.details}>
          <div><dt>{t('platformAudit.checkedAt')}</dt><dd><time dateTime={report.value.checkedAt}>{date.format(new Date(report.value.checkedAt))}</time></dd></div>
          <div><dt>{t('platformAudit.scopes')}</dt><dd>{formatNumber(report.value.scopes)}</dd></div>
          <div><dt>{t('platformAudit.issues')}</dt><dd><Badge tone={report.value.issueCount ? 'danger' : 'success'}>
            {formatNumber(report.value.issueCount)}
          </Badge></dd></div>
        </dl>
        {report.value.firstIssue && <p role="alert">{t('platformAudit.firstIssue', {
          scope: report.value.firstIssue.tenantId ?? t('platformPlugins.platform'), seq: report.value.firstIssue.firstBrokenSeq,
        })}</p>}
      </> : <p>{t('platformAudit.waiting')}</p>)}
    </section>
  </Card>
}

const openWork = ['queued', 'deferred', 'blocked', 'ready', 'active', 'failed'] as const

function QueueList() {
  const client = useApi()
  const { t, formatNumber } = useMessages()
  const [generation, refresh] = useState(0)
  const [query, setQuery] = useState('')
  const [scope, setScope] = useState('work')
  const load = useMemo(() => everyPage(client.platformQueues), [client])
  const search = query.trim().toLowerCase()
  return <PagedTable heading="h2" key={generation} title={t('platformJobs.queueStatus')} empty={t('platformJobs.noQueues')}
    action={<Button variant="secondary" onClick={() => refresh(value => value + 1)}>{t('platformJobs.refreshQueues')}</Button>}
    load={load} filter={{
      keep: queue => queue.id.toLowerCase().includes(search) && (scope === 'all' || queue.paused || openWork.some(counter => queue[counter] > 0)),
      empty: t(search ? 'platformJobs.noQueueMatch' : 'platformJobs.idle'),
      controls: (shown, total) => <ListFilter label={t('platformJobs.searchQueues')} query={query} onQuery={setQuery} shown={shown} total={total}
        choice={{ label: t('platformJobs.show'), value: scope, onChange: setScope,
          options: [{ value: 'work', label: t('platformJobs.withWork') }, { value: 'all', label: t('platformJobs.allQueues') }] }} />,
    }} columns={[
      { id: 'name', header: t('settings.name'), rowHeader: true, cell: queue => <code>{queue.id}</code> },
      { id: 'status', header: t('platform.status'), stack: 'end', cell: queue => <Badge>{t(queue.paused ? 'platformJobs.paused' : 'platformJobs.running')}</Badge> },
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
        { id: 'action', header: t('settings.action'), stack: 'plain', cell: delivery => <Button variant="secondary" onClick={() => select(delivery)}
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
    <AuditChecks />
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
