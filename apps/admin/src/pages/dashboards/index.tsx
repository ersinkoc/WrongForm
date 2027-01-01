import type { Dashboard, DashboardsPage, Revision } from '@wrongform/sdk'
import { AddIcon, Badge, Button, Card, Dialog, EmptyState, Field, Input, PulseIcon } from '@wrongform/ui'
import { useCallback, useState } from 'react'
import styles from '../../app.module.css'
import { RequestError, useAction, useActiveTenantId, useApi, useCreationKey, useCurrentUserId, useResource } from '../../api.js'
import { useMessages } from '../../i18n.js'
import { PageHeading } from '../../page-heading.js'
import { dashboardDetailPattern, dashboardPath, dashboardsPath, Link, matchPath, navigate, useRoute } from '../../router.js'
import { EditDashboardLayout } from './layout-editor.js'
import { AddWidget, DashboardMetrics } from './metrics.js'
import { DashboardReportScheduleControl } from './report-schedule.js'
import { DashboardSettings } from './settings.js'

function Visibility({ kind }: { readonly kind: Dashboard['definition']['visibility']['kind'] }) {
  const { t } = useMessages()
  return <Badge>{t(kind === 'roles' ? 'dashboards.roles' : kind === 'tenant' ? 'dashboards.organization' : 'dashboards.private')}</Badge>
}

function CreateDashboard() {
  const { t } = useMessages()
  const client = useApi()
  const keyFor = useCreationKey()
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const { busy, error, run } = useAction()
  return <Dialog.Root open={open} onOpenChange={next => { if (!busy) setOpen(next) }}>
    <Dialog.Trigger asChild><Button><AddIcon width={16} height={16} />{t('dashboards.new')}</Button></Dialog.Trigger>
    <Dialog.Content className="grid gap-4">
      <Dialog.Title>{t('dashboards.new')}</Dialog.Title>
      <Dialog.Description>{t('dashboards.createDescription')}</Dialog.Description>
      <form className="grid gap-4" onSubmit={event => {
        event.preventDefault()
        void run(async () => {
          const definition = { name: name.trim(), visibility: { kind: 'private' } as const, widgets: [], layout: [] }
          const created = await client.createDashboard(definition, keyFor(definition))
          setOpen(false)
          navigate(dashboardPath(created.value.id))
        })
      }}>
        <Field label={t('dashboards.name')}>{control => <Input {...control} required maxLength={160} value={name}
          disabled={busy} onChange={event => setName(event.currentTarget.value)} />}</Field>
        <RequestError error={error} />
        <div className="flex flex-wrap justify-end gap-2">
          <Dialog.Close asChild><Button type="button" variant="secondary" disabled={busy}>{t('settings.cancel')}</Button></Dialog.Close>
          <Button type="submit" disabled={busy || !name.trim()}>{t('dashboards.create')}</Button>
        </div>
      </form>
    </Dialog.Content>
  </Dialog.Root>
}

function DashboardCards({ firstPage }: { readonly firstPage: DashboardsPage }) {
  const { t, locale } = useMessages()
  const client = useApi()
  const [items, setItems] = useState(firstPage.items)
  const [cursor, setCursor] = useState(firstPage.nextCursor)
  const { busy, error, run } = useAction()
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'medium' })
  if (!items.length) return <Card><EmptyState title={t('dashboards.empty')} description={t('dashboards.emptyDescription')} /></Card>
  return <div className="grid gap-4">
    <ul className="m-0 grid min-w-0 list-none gap-4 p-0 md:grid-cols-2 2xl:grid-cols-3">
      {items.map(item => <li key={item.id} className="min-w-0">
        <Link href={dashboardPath(item.id)} className="group grid h-full gap-4 rounded-2xl border border-(--wf-color-border) bg-(--wf-color-surface) p-5 text-inherit no-underline transition-shadow hover:shadow-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--wf-color-focus)">
          <div className="flex items-center justify-between gap-3">
            <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-(--wf-color-background) text-(--wf-color-primary)"><PulseIcon width={20} height={20} /></span>
            <Visibility kind={item.visibility.kind} />
          </div>
          <div className="grid min-w-0 gap-1">
            <strong className="wrap-anywhere text-base group-hover:underline">{item.name}</strong>
            <time dateTime={item.updatedAt} className="text-sm text-(--wf-color-muted)">{t('dashboards.updated', { date: date.format(new Date(item.updatedAt)) })}</time>
          </div>
        </Link>
      </li>)}
    </ul>
    <RequestError error={error} />
    {cursor && <Button variant="secondary" className="justify-self-start" disabled={busy} onClick={() => void run(async () => {
      const next = await client.dashboards(cursor)
      setItems(previous => [...previous, ...next.items])
      setCursor(next.nextCursor)
    })}>{t('dashboards.more')}</Button>}
  </div>
}

function DashboardDirectory() {
  const { t } = useMessages()
  const client = useApi()
  const load = useCallback((signal: AbortSignal) => client.dashboards(null, signal), [client])
  const [result, reload] = useResource(load)
  return <div className="grid gap-5">
    <header className="flex flex-wrap items-center justify-between gap-3">
      <PageHeading>{t('dashboards.title')}</PageHeading>
      {result.kind === 'ready' && <CreateDashboard />}
    </header>
    {result.kind === 'loading' && <p role="status">{t('app.loading')}</p>}
    {result.kind === 'error' && <div><RequestError error={result.error} /><Button variant="secondary" onClick={reload}>{t('app.retry')}</Button></div>}
    {result.kind === 'ready' && <DashboardCards firstPage={result.value} />}
  </div>
}

function DashboardView({ initial }: { readonly initial: Revision<Dashboard> }) {
  const { t } = useMessages()
  const client = useApi()
  const [widgetTypes] = useResource(client.dashboardWidgetTypes)
  const plugins = widgetTypes.kind === 'ready' ? widgetTypes.value : []

  const user = useCurrentUserId()
  const [record, setRecord] = useState(initial)
  const { definition, createdBy } = record.value
  const owner = user === createdBy
  return <div className="grid gap-5">
    <header className="flex flex-wrap items-end justify-between gap-4">
      <div className="grid min-w-0 gap-1">
        <div className={styles.formCrumbs}><Link href={dashboardsPath}>{t('dashboards.title')}</Link></div>
        <PageHeading>{definition.name}</PageHeading>
        <div className="flex flex-wrap gap-2"><Visibility kind={definition.visibility.kind} />
          {!owner && <Badge>{t('dashboards.readOnly')}</Badge>}
        </div>
      </div>
      {owner && <div className="flex flex-wrap gap-2">
        <DashboardSettings record={record} onChange={setRecord} />
        <DashboardReportScheduleControl dashboardId={record.value.id} />
        <EditDashboardLayout record={record} onChange={setRecord} />
        <AddWidget record={record} onChange={setRecord} plugins={plugins} />
      </div>}
    </header>
    <DashboardMetrics key={record.etag} dashboard={record.value} plugins={plugins} />
  </div>
}

function DashboardDetail({ id }: { readonly id: string }) {
  const { t } = useMessages()
  const client = useApi()
  const load = useCallback((signal: AbortSignal) => client.dashboard(id, signal), [client, id])
  const [result, reload] = useResource(load)
  if (result.kind === 'loading') return <p role="status">{t('app.loading')}</p>
  if (result.kind === 'error') return <div className="grid justify-items-start gap-3">
    <Link href={dashboardsPath}>{t('dashboards.title')}</Link>
    <RequestError error={result.error} />
    <Button variant="secondary" onClick={reload}>{t('app.retry')}</Button>
  </div>
  return <DashboardView initial={result.value} />
}

export default function Dashboards() {
  const route = useRoute()
  const tenant = useActiveTenantId()
  const user = useCurrentUserId()
  const id = matchPath(dashboardDetailPattern, route.pathname)?.dashboardId
  const scope = JSON.stringify([tenant, user, id])
  return id ? <DashboardDetail id={id} key={scope} /> : <DashboardDirectory key={scope} />
}
