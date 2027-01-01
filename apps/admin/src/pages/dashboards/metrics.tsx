import { resolveText } from '@wrongform/plugin-sdk/client'
import { WrongformApiError } from '@wrongform/sdk'
import type { Dashboard, DashboardDistribution, DashboardMetric, DashboardPluginWidget, DashboardWidgetResult, Revision } from '@wrongform/sdk'
import { AddIcon, Button, Card, Dialog, EmptyState, Field, Select, Skeleton } from '@wrongform/ui'
import { useCallback, useState } from 'react'
import type { CSSProperties } from 'react'
import { collectPages, RequestError, useAction, useApi, useResource, useWorkspacePermission } from '../../api.js'
import { ExtensionBoundary } from '../../extension-boundary.js'
import { useMessages } from '../../i18n.js'
import { WorkflowMetrics } from '../forms/analytics/workflows.js'
import { AskResult } from '../inbox/ask-panel.js'
import { DistributionWidget, FunnelWidget, metricLabels, SeriesWidget } from './charts.js'
import { firstFreeCell } from './grid.js'
import type { DashboardCell } from './grid.js'
import { PluginWidgetView, usePluginWidget } from './plugin-widget.js'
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

function WidgetValue({ data, locale }: { readonly data: Exclude<DashboardWidgetResult, { kind: 'extension' }>; readonly locale: string }) {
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

function WidgetCard({ dashboardId, cell, widget, config, narrow }: {
  readonly dashboardId: string
  readonly cell: DashboardCell
  readonly widget: DashboardPluginWidget | undefined
  readonly config: unknown
  /** Shares its row with the next or previous card on phones. */
  readonly narrow: boolean
}) {
  const { t, locale } = useMessages()
  const client = useApi()
  const load = useCallback((signal: AbortSignal) => client.dashboardWidget(dashboardId, cell.widgetId, signal, { includeOptions: true }), [client, dashboardId, cell.widgetId])
  const [result, reload] = useResource(load)
  const position: GridPosition = { '--dashboard-column': `${cell.x + 1} / span ${cell.w}`, '--dashboard-row': `${cell.y + 1} / span ${cell.h}` }
  return <Card className={`@container min-w-0 content-start md:col-span-1 xl:col-(--dashboard-column) xl:row-(--dashboard-row) ${narrow ? '' : 'col-span-2'}`} style={position}>
    {result.kind === 'loading' && <div role="status" aria-label={t('app.loading')} className="grid gap-3">
      <Skeleton className="h-4 w-24" /><Skeleton className="h-9 w-20" />
    </div>}
    {result.kind === 'error' && <div className="grid justify-items-start gap-2">
      <p className="m-0 text-sm text-(--wf-color-muted)">{t('dashboards.widgetUnavailable')}</p>
      <Button variant="ghost" className="px-0!" onClick={reload}>{t('app.retry')}</Button>
    </div>}
    {result.kind === 'ready' && (result.value.kind === 'extension'
      ? <PluginWidgetView widget={widget} config={config} result={result.value} />
      : <WidgetValue data={result.value} locale={locale} />)}
  </Card>
}

function MetricValue({ metric, locale }: { readonly metric: DashboardMetric; readonly locale: string }) {
  const { t } = useMessages()
  const date = new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric', timeZone: 'UTC' })
  return <div className="grid content-start gap-2">
    <h2 className="m-0 text-sm! font-medium text-(--wf-color-muted)">{t(metricLabels[metric.metric])}</h2>
    <p className="m-0 text-3xl font-semibold tabular-nums tracking-tight">{new Intl.NumberFormat(locale).format(metric.value)}</p>
    <p className="m-0 wrap-anywhere text-sm font-medium">{metric.title}</p>
    <p className="m-0 text-xs text-(--wf-color-muted)">{date.formatRange(new Date(metric.from), new Date(metric.to))}</p>
  </div>
}

type Settings = {
  readonly record: Revision<Dashboard>
  readonly onChange: (record: Revision<Dashboard>) => void
  readonly plugins: readonly DashboardPluginWidget[]
}

function builtInWidget(type: string): type is keyof typeof widgetTypes { return Object.hasOwn(widgetTypes, type) }

function WidgetDialog({ record, onChange, onSaved, plugins, showBuiltIns }: Settings & {
  readonly onSaved: () => void
  readonly showBuiltIns: boolean
}) {
  const { t, locale } = useMessages()
  const client = useApi()
  const { definition } = record.value
  const [formId, setFormId] = useState('')
  const [type, setType] = useState(() => showBuiltIns ? 'count'
    : plugins.find(({ defaultSize: { w, h } }) => firstFreeCell(definition.layout, w, h))?.type ?? '')
  const pluginOptions = plugins.filter(({ type: option, defaultSize: { w, h } }) => option === type || firstFreeCell(definition.layout, w, h))
  const kind = builtInWidget(type) ? type : null
  const plugin = plugins.find(item => item.type === type)
  const registration = usePluginWidget(plugin)
  const custom = registration.kind === 'ready' && registration.value?.type === type ? registration.value : undefined
  const Inspector = custom?.inspector
  const [customConfig, setCustomConfig] = useState<unknown>({})
  const pluginError = <p role="alert">{t('dashboards.widgetUnavailable')}</p>
  const [metric, setMetric] = useState<DashboardMetric['metric']>('submissions')
  const [field, setField] = useState('')
  const [chart, setChart] = useState<DashboardDistribution['chart']>('bar')
  const [workflowId, setWorkflowId] = useState('')
  const [savedViewId, setSavedViewId] = useState('')
  const [days, setDays] = useState('30')
  const [stale, setStale] = useState(false)
  const { busy, error, run } = useAction()
  const usingBuiltIn = kind !== null
  const load = useCallback((signal: AbortSignal) => usingBuiltIn
    ? collectPages((cursor, request) => client.forms(cursor, request, {
      status: 'published', ...(definition.workspaceId && { workspaceId: definition.workspaceId }),
    }), signal) : Promise.resolve([]), [client, definition.workspaceId, usingBuiltIn])
  const [forms, reload] = useResource(load)
  const sourceForm = forms.kind === 'ready' && forms.value.some(form => form.id === formId) ? formId : ''
  const loadSources = useCallback(async (signal: AbortSignal) => {
    if (!sourceForm) return null
    if (kind === 'distribution') return { kind, formId: sourceForm, report: await client.formAnalyticsResponses(sourceForm, {}, signal) }
    if (kind === 'workflow') return { kind, formId: sourceForm, report: await client.formAnalyticsWorkflows(sourceForm, signal) }
    if (kind === 'saved-view') return { kind, formId: sourceForm, views: await collectPages((cursor, request) => client.savedViews(sourceForm, cursor, request), signal) }
    return null
  }, [client, kind, sourceForm])
  const [sources, reloadSources] = useResource(loadSources)
  const source = sources.kind === 'ready' && sources.value?.formId === sourceForm && sources.value.kind === kind ? sources.value : null
  const report = source?.kind === 'distribution' ? source.report : null
  const workflows = source?.kind === 'workflow' ? source.report.items : null
  const workflow = workflows?.find(item => item.id === workflowId) ?? workflows?.[0]
  const savedViews = source?.kind === 'saved-view' ? source.views : null
  const savedView = savedViews?.find(item => item.id === savedViewId) ?? savedViews?.[0]
  const fieldId = field || report?.fields[0]?.id
  const distribution = report?.version && fieldId && report.fields.some(item => item.id === fieldId)
    ? { version: report.version, fieldId, chart } : undefined
  const size = kind ? widgetTypes[kind] : plugin?.defaultSize
  const cell = size && firstFreeCell(definition.layout, size.w, size.h)
  const builtInConfig = !kind || !sourceForm || !showBuiltIns ? null : (() => {
    switch (kind) {
      case 'distribution': return distribution ? { formId: sourceForm, ...distribution } : null
      case 'workflow': return workflow ? { formId: sourceForm, workflowId: workflow.id, version: workflow.version, days: Number(days) } : null
      case 'saved-view': return savedView ? { formId: sourceForm, viewId: savedView.id } : null
      case 'funnel': return { formId: sourceForm }
      default: return { formId: sourceForm, metric }
    }
  })()
  const config = kind ? builtInConfig && { value: builtInConfig }
    : custom && customConfig !== undefined ? { value: customConfig } : null
  return <Dialog.Content className="grid gap-4" onEscapeKeyDown={event => { if (busy) event.preventDefault() }}
    onPointerDownOutside={event => { if (busy) event.preventDefault() }}>
    <Dialog.Title>{t('dashboards.addWidget')}</Dialog.Title>
    <Dialog.Description>{t(kind ? widgetTypes[kind].description : 'dashboards.extensionDescription')}</Dialog.Description>
    <form className="grid gap-4" onSubmit={event => {
      event.preventDefault()
      if (!cell || !config || stale) return
      void run(async () => {
        const id = crypto.randomUUID()
        try {
          onChange(await client.updateDashboard(record.value.id, { ...definition,
            layout: [...definition.layout, { ...cell, widgetId: id }],
            widgets: [...definition.widgets, { id, type: kind ? 'analytics/' + kind : type, config: config.value }],
          }, record.etag))
        } catch (failure) {
          if (failure instanceof WrongformApiError && failure.code === 'conflict.stale') setStale(true)
          throw failure
        }
        onSaved()
      })
    }}>
      <Field label={t('dashboards.widgetType')}>{control => <Select triggerProps={control} disabled={busy} value={type}
        onValueChange={value => { setType(value); setCustomConfig({}) }} options={[
          ...(showBuiltIns ? Object.entries(widgetTypes).map(([value, option]) => ({ value, label: t(option.label) })) : []),
          ...pluginOptions.map(({ type: value, label }) => ({ value, label: resolveText(label, locale, 'en') || Object.values(label)[0] || value })),
        ]} />}</Field>
      {kind && <>
      {forms.kind === 'loading' && <p role="status">{t('app.loading')}</p>}
      {forms.kind === 'error' && <div><RequestError error={forms.error} /><Button variant="secondary" onClick={reload}>{t('app.retry')}</Button></div>}
      {forms.kind === 'ready' && (forms.value.length > 0
        ? <Field label={t('dashboards.sourceForm')}>{control => <Select triggerProps={control} disabled={busy} value={sourceForm}
          placeholder={t('dashboards.chooseForm')} onValueChange={value => { setFormId(value); setField(''); setWorkflowId(''); setSavedViewId('') }}
          options={forms.value.map(form => ({ value: form.id, label: form.title }))} />}</Field>
        : <p className="m-0 text-sm text-(--wf-color-muted)">{t('dashboards.noSourceForms')}</p>)}
      </>}
      {plugin && (registration.kind === 'error' ? pluginError : !custom
        ? <p role="status">{t('app.loading')}</p>
        : Inspector && <ExtensionBoundary key={type} fallback={pluginError}>
          <Inspector config={customConfig} locale={locale} disabled={busy} onChange={value => setCustomConfig(() => value)} />
        </ExtensionBoundary>)}
      {(kind === 'count' || kind === 'trend') && <Field label={t('dashboards.metric')}>{control => <Select triggerProps={control} disabled={busy} value={metric}
        onValueChange={value => {
          if (value === 'views' || value === 'starts' || value === 'submissions') setMetric(value)
        }} options={Object.entries(metricLabels).map(([value, key]) => ({ value, label: t(key) }))} />}</Field>}
      {(kind === 'distribution' || kind === 'workflow' || kind === 'saved-view') && sourceForm && <>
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
      {stale && <Button type="button" variant="secondary" className="justify-self-start" disabled={busy}
        onClick={() => void run(async () => {
          const current = await client.dashboard(record.value.id)
          reload()
          reloadSources()
          onChange(current)
          setStale(false)
        })}>{t('dashboards.reload')}</Button>}
      <div className="flex flex-wrap justify-end gap-2">
        <Dialog.Close asChild><Button type="button" variant="secondary" disabled={busy}>{t('settings.cancel')}</Button></Dialog.Close>
        <Button type="submit" disabled={busy || stale || !cell || !config}>{t('dashboards.addWidget')}</Button>
      </div>
    </form>
  </Dialog.Content>
}

export function AddWidget(props: Settings) {
  const { t } = useMessages()
  const [open, setOpen] = useState(false)
  const { workspaceId, layout } = props.record.value.definition
  const canList = useWorkspacePermission('forms:read', workspaceId)
  const canAddBuiltIn = canList && Boolean(firstFreeCell(layout, widgetTypes.count.w, widgetTypes.count.h))
  const canAddPlugin = props.plugins.some(({ defaultSize: { w, h } }) => firstFreeCell(layout, w, h))
  if (!open && !canAddBuiltIn && !canAddPlugin) return null
  return <Dialog.Root open={open} onOpenChange={setOpen}>
    <Dialog.Trigger asChild><Button><AddIcon width={16} height={16} />{t('dashboards.addWidget')}</Button></Dialog.Trigger>
    {open && <WidgetDialog {...props} showBuiltIns={canList} onSaved={() => setOpen(false)} />}
  </Dialog.Root>
}

/** Neighbouring counters share a phone row; one without a partner keeps the full width. */
function pairedCards(cells: readonly DashboardCell[], isCount: (id: string) => boolean) {
  const paired = new Set<string>()
  let waiting: string | undefined
  for (const { widgetId } of cells) {
    if (!isCount(widgetId)) waiting = undefined
    else if (waiting === undefined) waiting = widgetId
    else {
      paired.add(waiting).add(widgetId)
      waiting = undefined
    }
  }
  return paired
}

export function DashboardMetrics({ dashboard, plugins }: {
  readonly dashboard: Dashboard
  readonly plugins: readonly DashboardPluginWidget[]
}) {
  const { t } = useMessages()
  const cells: readonly DashboardCell[] = dashboard.definition.layout
  if (!cells.length) return <Card><EmptyState title={t('dashboards.noWidgets')} /></Card>
  const sorted = [...cells].sort((a, b) => a.y - b.y || a.x - b.x)
  const narrow = pairedCards(sorted, id => dashboard.definition.widgets.find(widget => widget.id === id)?.type === 'analytics/count')
  return <div className="grid grid-cols-2 auto-rows-[minmax(4.5rem,auto)] gap-3 xl:grid-cols-12">
    {sorted.map(cell => {
      const definition = dashboard.definition.widgets.find(widget => widget.id === cell.widgetId)
      return <WidgetCard key={cell.widgetId} dashboardId={dashboard.id} cell={cell} narrow={narrow.has(cell.widgetId)}
        widget={plugins.find(widget => widget.type === definition?.type)} config={definition?.config} />
    })}
  </div>
}
