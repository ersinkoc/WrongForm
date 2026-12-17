import type { Dashboard, DashboardDistribution, DashboardMetric, DashboardWidgetResult, Revision } from '@wrongform/sdk'
import { AddIcon, Button, Card, Dialog, EmptyState, Field, Select, Skeleton } from '@wrongform/ui'
import { useCallback, useState } from 'react'
import type { CSSProperties } from 'react'
import { collectPages, RequestError, useAction, useApi, useResource, useWorkspacePermission } from '../../api.js'
import { useMessages } from '../../i18n.js'
import { WorkflowMetrics } from '../forms/analytics/workflows.js'
import { AskResult } from '../inbox/ask-panel.js'
import { DistributionWidget, FunnelWidget, metricLabels, SeriesWidget } from './charts.js'
import { firstFreeCell } from './grid.js'
import type { DashboardCell } from './grid.js'
import { SavedViewWidget } from './saved-view.js'

interface GridPosition extends CSSProperties {
  readonly '--dashboard-column': string
  readonly '--dashboard-row': string
}

const widgetTypes = {
  count: { label: 'dashboards.metric', description: 'dashboards.metricPeriod', w: 4, h: 2 },
  trend: { label: 'dashboards.trend', description: 'dashboards.metricPeriod', w: 6, h: 4 },
  funnel: { label: 'dashboards.funnel', description: 'dashboards.metricPeriod', w: 6, h: 4 },
  distribution: { label: 'dashboards.distribution', description: 'dashboards.distributionDescription', w: 6, h: 4 },
  workflow: { label: 'dashboards.workflow', description: 'dashboards.workflowDescription', w: 8, h: 5 },
  'saved-view': { label: 'dashboards.savedView', description: 'dashboards.savedViewDescription', w: 8, h: 5 },
} as const

function WidgetValue({ data, locale }: { readonly data: DashboardWidgetResult; readonly locale: string }) {
  const { t } = useMessages()
  switch (data.kind) {
    case 'series': return <SeriesWidget data={data} />
    case 'funnel': return <FunnelWidget data={data} />
    case 'distribution': return <DistributionWidget data={data} />
    case 'metric': return <MetricValue metric={data} locale={locale} />
    case 'saved-view': return <SavedViewWidget data={data} />
    case 'ask': return <div className="grid min-w-0 gap-4">
      <header className="grid gap-1">
        <h2 className="m-0 wrap-anywhere text-base font-semibold">{data.question}</h2>
        <p className="m-0 wrap-anywhere text-sm text-(--wf-color-muted)">{data.formTitle}</p>
      </header>
      <AskResult result={data} />
    </div>
    case 'workflow': return <div className="grid min-w-0 gap-4">
      <header className="grid gap-1">
        <h2 className="m-0 wrap-anywhere text-base font-semibold">{data.name}</h2>
        <p className="m-0 wrap-anywhere text-sm text-(--wf-color-muted)">{data.title} · {t('analytics.version', { number: data.version })}</p>
      </header>
      {data.steps.length > 0 ? <WorkflowMetrics report={data} /> : <p className="m-0 text-(--wf-color-muted)">{t('analytics.empty')}</p>}
    </div>
  }
}

function WidgetCard({ dashboardId, cell }: { readonly dashboardId: string; readonly cell: DashboardCell }) {
  const { t, locale } = useMessages()
  const client = useApi()
  const load = useCallback((signal: AbortSignal) => client.dashboardWidget(dashboardId, cell.widgetId, signal), [client, dashboardId, cell.widgetId])
  const [result, reload] = useResource(load)
  const position: GridPosition = { '--dashboard-column': `${cell.x + 1} / span ${cell.w}`, '--dashboard-row': `${cell.y + 1} / span ${cell.h}` }
  return <Card className="@container min-w-0 content-start xl:col-(--dashboard-column) xl:row-(--dashboard-row)" style={position}>
    {result.kind === 'loading' && <div role="status" aria-label={t('app.loading')} className="grid gap-3">
      <Skeleton className="h-4 w-24" /><Skeleton className="h-9 w-20" />
    </div>}
    {result.kind === 'error' && <div className="grid justify-items-start gap-2">
      <p className="m-0 text-sm text-(--wf-color-muted)">{t('dashboards.widgetUnavailable')}</p>
      <Button variant="ghost" onClick={reload}>{t('app.retry')}</Button>
    </div>}
    {result.kind === 'ready' && <WidgetValue data={result.value} locale={locale} />}
  </Card>
}

function MetricValue({ metric, locale }: { readonly metric: DashboardMetric; readonly locale: string }) {
  const { t } = useMessages()
  const date = new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric', timeZone: 'UTC' })
  return <div className="grid content-start gap-2">
    <h2 className="m-0 text-sm font-medium text-(--wf-color-muted)">{t(metricLabels[metric.metric])}</h2>
    <p className="m-0 text-3xl font-semibold tabular-nums tracking-tight">{new Intl.NumberFormat(locale).format(metric.value)}</p>
    <p className="m-0 wrap-anywhere text-sm font-medium">{metric.title}</p>
    <p className="m-0 text-xs text-(--wf-color-muted)">{date.formatRange(new Date(metric.from), new Date(metric.to))}</p>
  </div>
}

type Settings = { readonly record: Revision<Dashboard>; readonly onChange: (record: Revision<Dashboard>) => void }

function WidgetDialog({ record, onChange, onSaved }: Settings & { readonly onSaved: () => void }) {
  const { t } = useMessages()
  const client = useApi()
  const { definition } = record.value
  const [formId, setFormId] = useState('')
  const [kind, setKind] = useState<keyof typeof widgetTypes>('count')
  const [metric, setMetric] = useState<DashboardMetric['metric']>('submissions')
  const [field, setField] = useState('')
  const [chart, setChart] = useState<DashboardDistribution['chart']>('bar')
  const [workflowId, setWorkflowId] = useState('')
  const [savedViewId, setSavedViewId] = useState('')
  const [days, setDays] = useState('30')
  const { busy, error, run } = useAction()
  const load = useCallback((signal: AbortSignal) => collectPages((cursor, request) =>
    client.forms(cursor, request, { status: 'published', ...(definition.workspaceId && { workspaceId: definition.workspaceId }) }), signal), [client, definition.workspaceId])
  const [forms, reload] = useResource(load)
  const loadSources = useCallback(async (signal: AbortSignal) => {
    if (!formId) return null
    if (kind === 'distribution') return { kind, formId, report: await client.formAnalyticsResponses(formId, {}, signal) }
    if (kind === 'workflow') return { kind, formId, report: await client.formAnalyticsWorkflows(formId, signal) }
    if (kind === 'saved-view') return { kind, formId, views: await collectPages((cursor, request) => client.savedViews(formId, cursor, request), signal) }
    return null
  }, [client, kind, formId])
  const [sources, reloadSources] = useResource(loadSources)
  const source = sources.kind === 'ready' && sources.value?.formId === formId && sources.value.kind === kind ? sources.value : null
  const report = source?.kind === 'distribution' ? source.report : null
  const workflows = source?.kind === 'workflow' ? source.report.items : null
  const workflow = workflows?.find(item => item.id === workflowId) ?? workflows?.[0]
  const savedViews = source?.kind === 'saved-view' ? source.views : null
  const savedView = savedViews?.find(item => item.id === savedViewId) ?? savedViews?.[0]
  const fieldId = field || report?.fields[0]?.id
  const distribution = report?.version && fieldId && report.fields.some(item => item.id === fieldId)
    ? { version: report.version, fieldId, chart } : undefined
  const { w, h } = widgetTypes[kind]
  const cell = firstFreeCell(definition.layout, w, h)
  const config = !formId ? null : (() => {
    switch (kind) {
      case 'distribution': return distribution ? { formId, ...distribution } : null
      case 'workflow': return workflow ? { formId, workflowId: workflow.id, version: workflow.version, days: Number(days) } : null
      case 'saved-view': return savedView ? { formId, viewId: savedView.id } : null
      case 'funnel': return { formId }
      default: return { formId, metric }
    }
  })()
  return <Dialog.Content className="grid gap-4" onEscapeKeyDown={event => { if (busy) event.preventDefault() }}
    onPointerDownOutside={event => { if (busy) event.preventDefault() }}>
    <Dialog.Title>{t('dashboards.addWidget')}</Dialog.Title>
    <Dialog.Description>{t(widgetTypes[kind].description)}</Dialog.Description>
    <form className="grid gap-4" onSubmit={event => {
      event.preventDefault()
      if (!cell || !config) return
      void run(async () => {
        const id = crypto.randomUUID()
        onChange(await client.updateDashboard(record.value.id, { ...definition,
          layout: [...definition.layout, { ...cell, widgetId: id }],
          widgets: [...definition.widgets, { id, type: 'analytics/' + kind, config }],
        }, record.etag))
        onSaved()
      })
    }}>
      {forms.kind === 'loading' && <p role="status">{t('app.loading')}</p>}
      {forms.kind === 'error' && <div><RequestError error={forms.error} /><Button variant="secondary" onClick={reload}>{t('app.retry')}</Button></div>}
      {forms.kind === 'ready' && (forms.value.length > 0
        ? <Field label={t('dashboards.sourceForm')}>{control => <Select triggerProps={control} disabled={busy} value={formId}
          placeholder={t('dashboards.chooseForm')} onValueChange={value => { setFormId(value); setField(''); setWorkflowId(''); setSavedViewId('') }}
          options={forms.value.map(form => ({ value: form.id, label: form.title }))} />}</Field>
        : <p className="m-0 text-sm text-(--wf-color-muted)">{t('dashboards.noSourceForms')}</p>)}
      <Field label={t('dashboards.widgetType')}>{control => <Select triggerProps={control} disabled={busy} value={kind}
        onValueChange={value => {
          if (Object.hasOwn(widgetTypes, value)) setKind(value as keyof typeof widgetTypes)
        }} options={Object.entries(widgetTypes).map(([value, option]) => ({ value, label: t(option.label) }))} />}</Field>
      {(kind === 'count' || kind === 'trend') && <Field label={t('dashboards.metric')}>{control => <Select triggerProps={control} disabled={busy} value={metric}
        onValueChange={value => {
          if (value === 'views' || value === 'starts' || value === 'submissions') setMetric(value)
        }} options={Object.entries(metricLabels).map(([value, key]) => ({ value, label: t(key) }))} />}</Field>}
      {(kind === 'distribution' || kind === 'workflow' || kind === 'saved-view') && formId && <>
        {sources.kind === 'error' ? <div><RequestError error={sources.error} />
          <Button type="button" variant="secondary" onClick={reloadSources}>{t('app.retry')}</Button></div>
          : !source ? <p role="status">{t('app.loading')}</p>
            : report && (report.fields.length > 0 ? <>
              <Field label={t('analytics.field')}>{control => <Select triggerProps={control} disabled={busy} value={fieldId ?? ''}
                onValueChange={setField} options={report.fields.map(item => ({ value: item.id, label: item.label }))} />}</Field>
              <Field label={t('dashboards.chart')}>{control => <Select triggerProps={control} disabled={busy} value={chart}
                onValueChange={value => { if (value === 'bar' || value === 'pie') setChart(value) }}
                options={[{ value: 'bar', label: t('dashboards.bar') }, { value: 'pie', label: t('dashboards.pie') }]} />}</Field>
            </> : <p className="m-0 text-sm text-(--wf-color-muted)">{t('analytics.responsesEmpty')}</p>)}
        {workflows && (workflow ? <>
          <Field label={t('analytics.workflow')}>{control => <Select triggerProps={control} disabled={busy} value={workflow.id}
            onValueChange={setWorkflowId} options={workflows.map(item => ({
              value: item.id, label: `${item.name} · ${t('analytics.version', { number: item.version })}`,
            }))} />}</Field>
          <Field label={t('analytics.period')}>{control => <Select triggerProps={control} disabled={busy} value={days}
            onValueChange={setDays} options={['7', '30', '90'].map(days => ({ value: days, label: t('analytics.days', { days }) }))} />}</Field>
        </> : <p className="m-0 text-sm text-(--wf-color-muted)">{t('analytics.workflowsEmpty')}</p>)}
        {savedViews && (savedView ? <Field label={t('dashboards.savedView')}>{control => <Select triggerProps={control} disabled={busy}
          value={savedView.id} onValueChange={setSavedViewId} options={savedViews.map(item => ({
            value: item.id, label: `${item.name} · ${t(item.visibility === 'personal' ? 'dashboards.personalView' : 'dashboards.sharedView')}`,
          }))} />}</Field> : <p className="m-0 text-sm text-(--wf-color-muted)">{t('dashboards.noSavedViews')}</p>)}
      </>}
      {!cell && <p className="m-0 text-sm text-(--wf-color-muted)">{t('dashboards.noRoom')}</p>}
      <RequestError error={error} />
      {Boolean(error) && <Button variant="secondary" className="justify-self-start" disabled={busy}
        onClick={() => void run(async () => { onChange(await client.dashboard(record.value.id)); onSaved() })}>{t('dashboards.reload')}</Button>}
      <div className="flex flex-wrap justify-end gap-2">
        <Dialog.Close asChild><Button type="button" variant="secondary" disabled={busy}>{t('settings.cancel')}</Button></Dialog.Close>
        <Button type="submit" disabled={busy || !cell || !config}>{t('dashboards.addWidget')}</Button>
      </div>
    </form>
  </Dialog.Content>
}

export function AddWidget(props: Settings) {
  const { t } = useMessages()
  const [open, setOpen] = useState(false)
  const { workspaceId, layout } = props.record.value.definition
  const canList = useWorkspacePermission('forms:read', workspaceId)
  if (!canList || !firstFreeCell(layout, widgetTypes.count.w, widgetTypes.count.h)) return null
  return <Dialog.Root open={open} onOpenChange={setOpen}>
    <Dialog.Trigger asChild><Button><AddIcon width={16} height={16} />{t('dashboards.addWidget')}</Button></Dialog.Trigger>
    {open && <WidgetDialog {...props} onSaved={() => setOpen(false)} />}
  </Dialog.Root>
}

export function DashboardMetrics({ dashboard }: { readonly dashboard: Dashboard }) {
  const { t } = useMessages()
  const cells: readonly DashboardCell[] = dashboard.definition.layout
  if (!cells.length) return <Card><EmptyState title={t('dashboards.noWidgets')} /></Card>
  return <div className="grid auto-rows-[minmax(4.5rem,auto)] gap-3 md:grid-cols-2 xl:grid-cols-12">
    {[...cells].sort((a, b) => a.y - b.y || a.x - b.x).map(cell =>
      <WidgetCard key={cell.widgetId} dashboardId={dashboard.id} cell={cell} />)}
  </div>
}
