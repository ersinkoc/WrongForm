import type { PlatformAiUsageReport } from '@wrongform/sdk'
import { Button, Table } from '@wrongform/ui'
import type { TableColumn } from '@wrongform/ui'
import { useCallback, useState } from 'react'
import { RequestError, useApi, useResource } from '../../api.js'
import { useMessages } from '../../i18n.js'
import { PageHeading } from '../../page-heading.js'
import { AiUsageMonth, AiUsageSummary, formatAiUsageCost } from '../ai-usage-presentation.js'

type UsageRow = PlatformAiUsageReport['items'][number]

export default function PlatformAiUsage() {
  const { t, locale } = useMessages()
  const client = useApi()
  const [period, setPeriod] = useState(() => new Date().toISOString().slice(0, 7))
  const [cursors, setCursors] = useState<readonly (string | null)[]>([null])
  const cursor = cursors.at(-1)
  const load = useCallback((signal: AbortSignal) => client.platformAiUsageReport({ period, ...(cursor && { cursor }) }, signal),
    [client, period, cursor])
  const [state, retry] = useResource(load)
  const numbers = new Intl.NumberFormat(locale)
  const columns: TableColumn<UsageRow>[] = [
    { id: 'name', header: t('ai.usageOrganization'), rowHeader: true, cell: row => <span className="[overflow-wrap:anywhere]">{row.name}</span> },
    { id: 'attempts', header: t('ai.usageAttempts'), cell: row => numbers.format(BigInt(row.attempts)) },
    { id: 'tokens', header: t('ai.usageTokens'), cell: row => numbers.format(BigInt(row.inputTokens) + BigInt(row.outputTokens)) },
    { id: 'cost', header: t('ai.usageCost'), cell: row => row.pricedAttempts === '0' ? t('ai.usageNoPrice') : formatAiUsageCost(row.costMicros, locale) },
  ]
  const report = state.kind === 'ready' && state.value.period === period ? state.value : undefined
  const next = report?.nextCursor
  return <div className="grid min-w-0 gap-4">
    <div className="flex flex-wrap items-end justify-between gap-3">
      <PageHeading>{t('navigation.platformAiUsage')}</PageHeading>
      <AiUsageMonth period={period} onChange={value => {
        setPeriod(value)
        setCursors([null])
      }} />
    </div>
    {report ? <>
      <AiUsageSummary total={report.total} />
      <Table label={t('ai.usageByOrganization')} columns={columns} rows={report.items} getRowKey={row => row.id}
        empty={t('ai.usageEmpty')} stack className="min-w-0 tabular-nums" />
    </> : state.kind === 'error'
      ? <div className="grid justify-items-start gap-2"><RequestError error={state.error} />
        <Button variant="secondary" onClick={retry}>{t('app.retry')}</Button></div>
      : <p role="status">{t('app.loading')}</p>}
    {(cursors.length > 1 || next) && <div className="flex flex-wrap items-center justify-end gap-2">
      <Button variant="secondary" disabled={cursors.length < 2} onClick={() => setCursors(current => current.slice(0, -1))}>
        {t('ai.usagePrevious')}</Button>
      <Button variant="secondary" disabled={!next} onClick={() => {
        if (next) setCursors(current => current.at(-1) === next ? current : [...current, next])
      }}>{t('ai.usageNext')}</Button>
    </div>}
  </div>
}
