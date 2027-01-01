import type { WorkflowAnalytics } from '@wrongform/sdk'
import { Button, Card, Field, Select } from '@wrongform/ui'
import { useCallback, useState } from 'react'
import { RequestError, useApi, useResource } from '../../../api.js'
import { useMessages } from '../../../i18n.js'

export function WorkflowAnalyticsPanel({ formId }: { readonly formId: string }) {
  const { t } = useMessages()
  const client = useApi()
  const [selected, setSelected] = useState<string>()
  const load = useCallback((signal: AbortSignal) => client.formAnalyticsWorkflows(formId, signal), [client, formId])
  const [result, reload] = useResource(load)
  if (result.kind === 'loading') return <p role="status">{t('app.loading')}</p>
  if (result.kind === 'error') return <><RequestError error={result.error} /><Button variant="secondary" onClick={reload}>{t('app.retry')}</Button></>
  const workflow = selected ?? result.value.items[0]?.id
  if (!workflow) return <Card><p className="m-0">{t('analytics.workflowsEmpty')}</p></Card>
  return <section className="grid min-w-0 gap-4">
    <Card className="@container grid gap-3">
      <div className="max-w-sm">
        <Field label={t('analytics.workflow')}>{control => <Select triggerProps={control} value={workflow} onValueChange={setSelected}
          options={result.value.items.map(({ id, name }) => ({ value: id, label: name }))} />}</Field>
      </div>
      <WorkflowReport key={workflow} id={workflow} />
    </Card>
  </section>
}

function WorkflowReport({ id }: { readonly id: string }) {
  const { t } = useMessages()
  const client = useApi()
  const [days, setDays] = useState('30')
  const [version, setVersion] = useState('current')
  const load = useCallback((signal: AbortSignal) => client.workflowAnalytics(id,
    { days: Number(days), ...(version !== 'current' && { version: Number(version) }) }, signal), [client, days, id, version])
  const [result, reload] = useResource(load, { keepPrevious: true })
  if (result.kind === 'loading') return <p role="status">{t('app.loading')}</p>
  if (result.kind === 'error') return <><RequestError error={result.error} /><Button className="justify-self-start" variant="secondary" onClick={reload}>{t('app.retry')}</Button></>
  const report = result.value
  return <>
    <div className="grid gap-3 sm:grid-cols-2">
      <Field label={t('analytics.period')}>{control => <Select triggerProps={control} value={days} onValueChange={setDays}
        options={['7', '30', '90'].map(days => ({ value: days, label: t('analytics.days', { days }) }))} />}</Field>
      <Field label={t('analytics.publication')}>{control => <Select triggerProps={control} value={version} onValueChange={setVersion}
        options={[{ value: 'current', label: t('analytics.currentVersion') }, ...report.availableVersions.map(number => ({
          value: String(number), label: t('analytics.version', { number }),
        }))]} />}</Field>
    </div>
    {report.steps.length > 0 ? <WorkflowMetrics report={report} /> : <p className="m-0 text-(--wf-color-muted)">{t('analytics.empty')}</p>}
  </>
}

export function WorkflowMetrics({ report }: { readonly report: Omit<WorkflowAnalytics, 'availableVersions'> }) {
  const { t, locale } = useMessages()
  const format = new Intl.NumberFormat(locale)
  const percent = new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 1 })
  const durations = [
    { unit: 'day', size: 86_400_000 }, { unit: 'hour', size: 3_600_000 },
    { unit: 'minute', size: 60_000 }, { unit: 'second', size: 1_000 },
  ].map(({ unit, size }) => ({ size, format: new Intl.NumberFormat(locale, { style: 'unit', unit, maximumFractionDigits: 1 }) }))
  const days = new Intl.DateTimeFormat(locale, { dateStyle: 'medium' })
  function duration(ms: number | null) {
    if (ms === null) return '—'
    const selected = durations.find(({ size }) => ms >= size) ?? durations.at(-1)
    return selected?.format.format(ms / selected.size) ?? '—'
  }
  const sum = (key: 'approved' | 'rejected' | 'waiting' | 'breaches' | 'deadlines' | 'waitingUnderHour' | 'waitingUnderDay' | 'waitingDayOrMore') =>
    report.steps.reduce((total, step) => total + step[key], 0)
  const approved = sum('approved')
  const rejected = sum('rejected')
  const waiting = sum('waiting')
  const breaches = sum('breaches')
  const deadlines = sum('deadlines')
  const bands = [
    { label: t('analytics.waitingUnderHour'), count: sum('waitingUnderHour'), color: 'bg-(--wf-color-primary)' },
    { label: t('analytics.waitingUnderDay'), count: sum('waitingUnderDay'), color: 'bg-(--wf-color-primary)/55' },
    { label: t('analytics.waitingDayOrMore'), count: sum('waitingDayOrMore'), color: 'bg-(--wf-color-danger)' },
  ]
  const headers = [t('analytics.step'), t('analytics.submissions'), t('analytics.average'), t('analytics.median'), t('analytics.approved'),
    t('analytics.rejected'), t('analytics.sla'), t('analytics.waiting')]
  return <>
    <dl className="m-0 grid grid-cols-2 gap-2 @min-[44rem]:grid-cols-4">
      {[
        { label: t('analytics.approved'), value: format.format(approved), detail: approved + rejected === 0 ? '' : percent.format(approved / (approved + rejected)) },
        { label: t('analytics.rejected'), value: format.format(rejected), detail: approved + rejected === 0 ? '' : percent.format(rejected / (approved + rejected)) },
        { label: t('analytics.sla'), value: deadlines ? percent.format(breaches / deadlines) : '—',
          detail: deadlines ? t('analytics.slaCount', { breaches: format.format(breaches), deadlines: format.format(deadlines) }) : '' },
        { label: t('analytics.waiting'), value: format.format(waiting), detail: '' },
      ].map(({ label, value, detail }) => <div key={label} className="min-w-0 rounded-xl border border-(--wf-color-border) px-3 py-3">
        <dt className="text-sm text-(--wf-color-muted)">{label}</dt>
        <dd className="m-0 text-xl font-semibold tabular-nums">{value}</dd>
        {detail && <dd className="m-0 text-sm text-(--wf-color-muted)">{detail}</dd>}
      </div>)}
    </dl>
    {waiting > 0 && <section className="grid gap-2">
      <h2 className="m-0 text-sm font-semibold">{t('analytics.waitingAge')}</h2>
      <div aria-hidden="true" className="flex h-2 overflow-hidden rounded-full bg-(--wf-color-surface)">
        {bands.map(({ label, count, color }) => <div key={label} className={color} style={{ width: count * 100 / waiting + '%' }} />)}
      </div>
      <ul className="m-0 flex list-none flex-wrap gap-x-4 gap-y-1 p-0 text-sm text-(--wf-color-muted)">
        {bands.map(({ label, count }) => <li key={label}>{label} · {format.format(count)}</li>)}
      </ul>
    </section>}
    <div className="min-w-0 overflow-x-auto" role="region" aria-label={t('analytics.workflowSteps')} tabIndex={0}>
      <table className="w-full border-collapse text-xs @min-[44rem]:text-sm" aria-label={t('analytics.workflowSteps')}>
        <thead><tr className="border-b border-(--wf-color-border) text-(--wf-color-muted)">
          {headers.map((label, index) => <th key={label} scope="col" className={`px-1.5 py-2 align-bottom font-medium @min-[44rem]:px-2 @min-[44rem]:whitespace-nowrap ${index ? 'text-end' : 'text-start'}`}>{label}</th>)}
        </tr></thead>
        <tbody>{report.steps.map(step => <tr key={step.id} className="border-b border-(--wf-color-border) last:border-0">
          <th scope="row" className="max-w-72 break-words px-1.5 py-2 text-start font-medium @min-[44rem]:px-2">{step.name}</th>
          <td className="px-1.5 py-2 text-end tabular-nums @min-[44rem]:px-2">{format.format(step.completed)}</td>
          <td className="whitespace-nowrap px-1.5 py-2 text-end tabular-nums @min-[44rem]:px-2">{duration(step.averageMs)}</td>
          <td className="whitespace-nowrap px-1.5 py-2 text-end tabular-nums @min-[44rem]:px-2">{duration(step.medianMs)}</td>
          <td className="px-1.5 py-2 text-end tabular-nums @min-[44rem]:px-2">{format.format(step.approved)}</td>
          <td className="px-1.5 py-2 text-end tabular-nums @min-[44rem]:px-2">{format.format(step.rejected)}</td>
          <td className="whitespace-nowrap px-1.5 py-2 text-end tabular-nums @min-[44rem]:px-2">{step.deadlines ? percent.format(step.breaches / step.deadlines) : '—'}</td>
          <td className="px-1.5 py-2 text-end tabular-nums @min-[44rem]:px-2">{format.format(step.waiting)}</td>
        </tr>)}</tbody>
      </table>
    </div>
    {report.steps.some(step => step.measured < step.completed) &&
      <p className="m-0 text-xs text-(--wf-color-muted)">{t('analytics.workflowTimingCoverage')}</p>}
    <p className="m-0 text-xs text-(--wf-color-muted)">{t('analytics.workflowRange', {
      from: days.format(new Date(report.from)), to: days.format(new Date(report.asOf)),
    })}</p>
  </>
}
