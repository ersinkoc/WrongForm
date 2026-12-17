import type { DashboardDistribution, DashboardFunnel, DashboardSeries } from '@wrongform/sdk'
import { AggregateChart } from '@wrongform/ui'
import { useMessages } from '../../i18n.js'
import { ChoiceCounts } from '../forms/analytics/choice-counts.js'

export const metricLabels = { views: 'analytics.views', starts: 'analytics.starts', submissions: 'analytics.submissions' } as const
const stages = ['views', 'starts', 'submissions'] as const

export function WidgetTitle({ title, from, to, label }: {
  readonly title: string
  readonly from: string
  readonly to: string
  readonly label: string
}) {
  const { locale } = useMessages()
  const date = new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric', timeZone: 'UTC' })
  return <header className="grid gap-1">
    <h2 className="m-0 text-base font-semibold">{label}</h2>
    <p className="m-0 wrap-anywhere text-sm text-(--wf-color-muted)">{title}</p>
    <p className="m-0 text-xs text-(--wf-color-muted)">{date.formatRange(new Date(from), new Date(to))}</p>
  </header>
}

export function SeriesWidget({ data }: { readonly data: DashboardSeries }) {
  const { t, locale } = useMessages()
  const label = t(metricLabels[data.metric])
  const date = new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric', timeZone: 'UTC' })
  const number = new Intl.NumberFormat(locale)
  const points = data.points.map(({ day, value }) => ({ label: date.format(new Date(day)), value }))
  return <div className="grid min-w-0 content-start gap-3">
    <WidgetTitle {...data} label={t('dashboards.trendTitle', { metric: label })} />
    <AggregateChart kind="line" title={t('dashboards.trendTitle', { metric: label })} points={points} formatNumber={number.format} />
    <details className="text-sm">
      <summary className="cursor-pointer font-medium">{t('analytics.dailyTotals')}</summary>
      <table className="mt-2 w-full table-fixed text-start">
        <caption className="sr-only">{t('dashboards.trendTitle', { metric: label })}</caption>
        <thead><tr><th scope="col" className="text-start">{t('analytics.date')}</th><th scope="col" className="text-end">{label}</th></tr></thead>
        <tbody>{points.map(point => <tr key={point.label} className="border-t border-(--wf-color-border)">
          <th scope="row" className="py-1 text-start font-normal">{point.label}</th><td className="text-end tabular-nums">{number.format(point.value)}</td>
        </tr>)}</tbody>
      </table>
    </details>
  </div>
}

export function FunnelWidget({ data }: { readonly data: DashboardFunnel }) {
  const { t, locale } = useMessages()
  const number = new Intl.NumberFormat(locale)
  const percent = new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 1 })
  const maximum = Math.max(1, ...stages.map(stage => data.totals[stage]))
  return <div className="grid content-start gap-4">
    <WidgetTitle {...data} label={t('dashboards.funnel')} />
    <ol className="m-0 grid list-none gap-3 p-0" aria-label={t('dashboards.funnel')}>
      {stages.map((stage, index) => {
        const previous = stages[index - 1]
        const value = data.totals[stage]
        const percentage = previous && data.totals[previous] > 0 ? percent.format(value / data.totals[previous]) : undefined
        return <li key={stage} className="grid gap-1">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3">
            <span className="text-sm">{t(metricLabels[stage])}</span>
            <span className="text-sm font-semibold tabular-nums">{number.format(value)}</span>
          </div>
          <div aria-hidden="true" className="h-1.5 rounded-full bg-(--wf-color-background)">
            <div className="h-full rounded-full bg-(--wf-color-primary)" style={{ width: `${100 * value / maximum}%` }} />
          </div>
          {percentage && <span className="text-xs text-(--wf-color-muted)">{t('dashboards.stageConversion', { percentage })}</span>}
        </li>
      })}
    </ol>
  </div>
}

export function DistributionWidget({ data }: { readonly data: DashboardDistribution }) {
  const { t, locale } = useMessages()
  const number = new Intl.NumberFormat(locale)
  const visible = data.choices.flatMap(({ label, count }) => count === null ? [] : [{ label, value: count }])
  const pie = data.chart === 'pie'
  return <section className="grid min-w-0 content-start gap-3" aria-label={data.fieldLabel}>
    <header className="grid gap-1">
      <h2 className="m-0 wrap-anywhere text-base font-semibold">{data.fieldLabel}</h2>
      <p className="m-0 wrap-anywhere text-sm text-(--wf-color-muted)">{data.title}</p>
      <p className="m-0 text-xs text-(--wf-color-muted)">{t('analytics.responsesScope', { version: data.version })}</p>
    </header>
    {pie && visible.some(point => point.value > 0) && <>
      <p className="m-0 text-sm text-(--wf-color-muted)">{t(data.multiple ? 'dashboards.visibleSelections' : 'dashboards.visibleChoices')}</p>
      <AggregateChart kind="pie" title={t('dashboards.visibleChoices')} points={visible} formatNumber={number.format} />
    </>}
    <ChoiceCounts choices={data.choices} bars={!pie} />
  </section>
}
