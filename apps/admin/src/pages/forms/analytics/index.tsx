import { WrongformApiError } from '@wrongform/sdk'
import type { FormAnalyticsFields, FormAnalyticsFunnel } from '@wrongform/sdk'
import { Button, Card, Field, Select, Tabs } from '@wrongform/ui'
import { useCallback, useState } from 'react'
import { RequestError, useApi, useResource } from '../../../api.js'
import { useMessages } from '../../../i18n.js'
import { PageHeading } from '../../../page-heading.js'
import { FormCrumbs, FormTabs } from '../form-tabs.js'
import { formAnalyticsPattern, matchPath, useRoute } from '../../../router.js'

import { ResponseDistributions } from './distributions.js'
import { WorkflowAnalyticsPanel } from './workflows.js'

const dayMs = 86_400_000
const stages = ['views', 'starts', 'submissions'] as const
const allVersions = 'all'

function formatDay(locale: string, iso: string) {
  return new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(iso))
}

export default function FormAnalytics() {
  const { pathname } = useRoute()
  const formId = matchPath(formAnalyticsPattern, pathname)?.formId ?? ''
  return <FormAnalyticsReport key={formId} formId={formId} />
}

export function FormAnalyticsReport({ formId }: { readonly formId: string }) {
  const { t, locale } = useMessages()
  const client = useApi()
  const [period, setPeriod] = useState('30')
  const [version, setVersion] = useState(allVersions)
  const [tab, setTab] = useState('overview')
  const load = useCallback(async (signal: AbortSignal) => {
    const now = Date.now()
    const range = period === '30' ? {} : {
      from: new Date(now - Number(period) * dayMs).toISOString().slice(0, 10),
      to: new Date(now - dayMs).toISOString().slice(0, 10),
    }
    const filter = { ...range, ...(version !== allVersions && { version: Number(version) }) }
    const [funnel, fields] = await Promise.all([
      client.formAnalyticsFunnel(formId, filter, signal), client.formAnalyticsFields(formId, filter, signal),
    ])
    return { funnel, fields }
  }, [client, formId, period, version])
  const [result, reload] = useResource(load, { keepPrevious: true })
  const data = result.kind === 'ready' ? result.value : undefined
  const activeTab = tab === 'responses' && !data?.funnel.responsesAvailable ? 'overview' : tab
  return <div className="grid w-full gap-5">
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div className="grid min-w-0 gap-1">
        <FormCrumbs formId={formId} title={data?.funnel.title} />
        <PageHeading>{t('analytics.title')}</PageHeading>
      </div>
      {data && activeTab !== 'workflows' && <div className={activeTab === 'responses' ? 'grid gap-3' : 'grid grid-cols-2 gap-3'}>
        {activeTab !== 'responses' && <Field label={t('analytics.period')}>{control => <Select triggerProps={control} value={period} onValueChange={setPeriod}
          options={['7', '30', '90'].map(days => ({ value: days, label: t('analytics.days', { days }) }))} />}</Field>}
        <Field label={t('analytics.publication')}>{control => <Select triggerProps={control} value={version} onValueChange={setVersion}
          options={[{ value: allVersions, label: t('analytics.allVersions') }, ...data.funnel.availableVersions.map(number => ({
            value: String(number), label: t('analytics.version', { number }),
          }))]} />}</Field>
      </div>}
    </div>
    <FormTabs formId={formId} current="analytics" />
    {result.kind === 'loading' && <p role="status">{t('app.loading')}</p>}
    {result.kind === 'error' && (result.error instanceof WrongformApiError && result.error.code === 'http.not_found'
      ? <Card><p className="m-0">{t('analytics.unavailable')}</p></Card>
      : <><RequestError error={result.error} /><Button className="justify-self-start" variant="secondary" onClick={reload}>{t('app.retry')}</Button></>)}
    {data && <>
      {activeTab !== 'responses' && activeTab !== 'workflows' && <p className="m-0 text-sm text-(--wf-color-muted)">{t('analytics.range', {
        from: formatDay(locale, data.funnel.from), to: formatDay(locale, data.funnel.to),
      })}</p>}
      <Tabs.Root value={activeTab} onValueChange={setTab} className="grid min-w-0 gap-4">
        <Tabs.List aria-label={t('analytics.title')}
          className="flex-nowrap! overflow-x-auto [&>button]:flex-none [&>button]:whitespace-nowrap [&>button]:-outline-offset-2!">
          <Tabs.Trigger value="overview">{t('analytics.overview')}</Tabs.Trigger>
          <Tabs.Trigger value="fields">{t('analytics.pageAndFields')}</Tabs.Trigger>
          {data.funnel.responsesAvailable && <Tabs.Trigger value="responses">{t('analytics.responses')}</Tabs.Trigger>}
          <Tabs.Trigger value="workflows">{t('analytics.workflows')}</Tabs.Trigger>
        </Tabs.List>
        <Tabs.Content value="overview" className="grid min-w-0 gap-4"><Overview report={data.funnel} /></Tabs.Content>
        <Tabs.Content value="fields" className="grid min-w-0 gap-4"><Interactions report={data.fields} /></Tabs.Content>
        {data.funnel.responsesAvailable && <Tabs.Content value="responses">
          <ResponseDistributions key={version} formId={formId} {...(version !== allVersions && { version: Number(version) })} />
        </Tabs.Content>}
        <Tabs.Content value="workflows"><WorkflowAnalyticsPanel key={formId} formId={formId} /></Tabs.Content>
      </Tabs.Root>
    </>}
  </div>
}

function Overview({ report }: { readonly report: FormAnalyticsFunnel }) {
  const { t, locale } = useMessages()
  const format = new Intl.NumberFormat(locale)
  const peak = Math.max(1, ...report.days.map(day => day.views))
  const days = new Map(report.days.map(day => [day.day, day]))
  const origin = Date.parse(report.from)
  const timeline = Array.from({ length: Math.round((Date.parse(report.to) - origin) / dayMs) + 1 }, (_, index) => {
    const day = new Date(origin + index * dayMs).toISOString().slice(0, 10)
    return { day, counts: days.get(day) }
  })
  const activity = report.days.some(day => day.views || day.starts || day.submissions)
  return <>
    <dl className="m-0 grid grid-cols-3 gap-2 sm:gap-3">
      {stages.map(stage => <Card key={stage} className="grid min-w-0 content-start gap-1 px-3! py-4 sm:px-4!">
        <dt className="text-xs font-medium sm:text-sm text-(--wf-color-muted)">{t(`analytics.${stage}`)}</dt>
        <dd className="m-0 text-xl font-semibold tabular-nums wrap-anywhere sm:text-3xl">{format.format(report.totals[stage])}</dd>
      </Card>)}
    </dl>
    {activity ? <Card className="grid min-w-0 gap-3">
      <h2 className="m-0 text-base font-semibold">{t('analytics.trend')}</h2>
      <div aria-hidden="true" className="flex h-32 items-end gap-px border-b border-(--wf-color-border) sm:gap-1">
        {timeline.map(({ day, counts }) => <div key={day} className="min-w-0 flex-1 rounded-t-sm bg-(--wf-color-primary)"
          title={`${formatDay(locale, day)} · ${format.format(counts?.views ?? 0)}`}
          style={{ height: Math.max(1, (counts?.views ?? 0) * 100 / peak) + '%' }} />)}
      </div>
      <details className="text-sm">
        <summary className="cursor-pointer font-medium">{t('analytics.dailyTotals')}</summary>
        <MetricsTable label={t('analytics.date')} metrics={stages.map(stage => t(`analytics.${stage}`))}
          rows={timeline.map(({ day, counts }) => [day, formatDay(locale, day),
            ...stages.map(stage => format.format(counts?.[stage] ?? 0))])} />
      </details>
    </Card> : <Card><p className="m-0 text-(--wf-color-muted)">{t('analytics.empty')}</p></Card>}
    {activity && <div className="grid min-w-0 gap-4 lg:grid-cols-2">
      <Card className="min-w-0"><MetricsTable label={t('analytics.publication')} metrics={stages.map(stage => t(`analytics.${stage}`))}
        rows={report.versions.map(row => [String(row.version), t('analytics.version', { number: row.version }),
          ...stages.map(stage => format.format(row[stage]))])} /></Card>
      <Card className="min-w-0"><MetricsTable label={t('analytics.device')} metrics={[t('analytics.views'), t('analytics.submissions')]}
        rows={report.devices.map(row => [row.device, t(`analytics.device.${row.device}`), format.format(row.views), format.format(row.submissions)])} /></Card>
      <Card className="min-w-0"><MetricsTable label={t('analytics.language')} metrics={[t('analytics.views'), t('analytics.submissions')]}
        rows={report.locales.map(row => [row.locale, row.locale === 'und' ? t('analytics.device.unknown') : row.locale,
          format.format(row.views), format.format(row.submissions)])} /></Card>
    </div>}
  </>
}

function Interactions({ report }: { readonly report: FormAnalyticsFields }) {
  const { t, locale } = useMessages()
  const count = new Intl.NumberFormat(locale)
  const seconds = new Intl.NumberFormat(locale, { style: 'unit', unit: 'second', maximumFractionDigits: 1 })
  const average = (ms: number, samples: number) => samples ? seconds.format(ms / samples / 1_000) : '—'
  return <>
    {!report.pages.length && !report.fields.length && <Card><p className="m-0">{t('analytics.empty')}</p></Card>}
    {report.pages.length > 0 && <Card className="min-w-0"><MetricsTable label={t('analytics.page')} metrics={[
      t('analytics.entries'), t('analytics.average'), t('analytics.abandons'),
    ]} rows={report.pages.map(page => [page.id, page.label ?? page.id, count.format(page.entries),
      average(page.durationMs, page.exits), count.format(page.abandons)])} /></Card>}
    {report.fields.length > 0 && <Card className="min-w-0"><MetricsTable label={t('analytics.field')} metrics={[
      t('analytics.focuses'), t('analytics.average'), t('analytics.errorRate'), t('analytics.abandons'),
    ]} rows={report.fields.map(field => [field.id, field.label ?? field.id, count.format(field.focuses),
      average(field.durationMs, field.blurs), field.blurs ? new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 1 })
        .format(field.errorBlurs / field.blurs) : '—', count.format(field.abandons)])} /></Card>}
  </>
}

function MetricsTable({ label, metrics, rows }: {
  readonly label: string
  readonly metrics: readonly string[]
  readonly rows: readonly (readonly string[])[]
}) {
  return <div className="min-w-0 overflow-x-auto">
    <table className="w-full border-collapse text-sm" aria-label={label}>
      <thead><tr className="border-b border-(--wf-color-border) text-(--wf-color-muted)">
        <th scope="col" className="px-2 py-2 text-start font-medium">{label}</th>
        {metrics.map(metric => <th key={metric} scope="col" className="whitespace-nowrap px-2 py-2 text-end font-medium">{metric}</th>)}
      </tr></thead>
      <tbody>{rows.map(([id, name, ...values]) => <tr key={id} className="border-b border-(--wf-color-border) last:border-0">
        <th scope="row" className="max-w-72 break-words px-2 py-2 text-start font-medium">{name}</th>
        {values.map((value, index) => <td key={metrics[index]} className="whitespace-nowrap px-2 py-2 text-end tabular-nums">{value}</td>)}
      </tr>)}</tbody>
    </table>
  </div>
}
