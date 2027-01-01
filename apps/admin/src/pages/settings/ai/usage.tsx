import { aiFeatures } from '@wrongform/sdk'
import type { AiUsageGroup, AiUsageReport } from '@wrongform/sdk'
import { Button, Table, Tabs } from '@wrongform/ui'
import type { TableColumn } from '@wrongform/ui'
import { useCallback, useState } from 'react'
import styles from '../../../app.module.css'
import { RequestError, useApi, useResource } from '../../../api.js'
import { useMessages } from '../../../i18n.js'
import { PageHeading } from '../../../page-heading.js'
import { Link } from '../../../router.js'
import { AiUsageMonth, AiUsageSummary, formatAiUsageCost } from '../../ai-usage-presentation.js'

const groups = ['feature', 'model', 'day'] as const
type UsageRow = AiUsageReport['rows'][number]

function ActivityReport({ report }: { readonly report: AiUsageReport }) {
  const { t, locale } = useMessages()
  const { total, group, rows, truncated } = report
  const numbers = new Intl.NumberFormat(locale)
  const dates = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' })
  const count = (value: string) => numbers.format(BigInt(value))
  const tokens = (row: Pick<UsageRow, 'inputTokens' | 'outputTokens'>) => numbers.format(BigInt(row.inputTokens) + BigInt(row.outputTokens))
  const columns: TableColumn<UsageRow>[] = [
    { id: 'group', header: t(`ai.usageGroup.${group}`), rowHeader: true, cell: row => {
      if (group === 'day') return dates.format(new Date(row.key + 'T00:00:00Z'))
      if (group === 'model') return <span className="grid min-w-0 gap-1 [overflow-wrap:anywhere]">
        {row.model}<small className="text-(--wf-color-muted)">{row.key}</small>
      </span>
      const feature = aiFeatures.find(value => value === row.key)
      return feature ? t(`ai.feature.${feature}`) : row.key
    } },
    { id: 'attempts', header: t('ai.usageAttempts'), cell: row => count(row.attempts) },
    { id: 'tokens', header: t('ai.usageTokens'), cell: row => tokens(row) },
    { id: 'cost', header: t('ai.usageCost'), cell: row => row.pricedAttempts === '0' ? t('ai.usageNoPrice') : formatAiUsageCost(row.costMicros, locale) },
  ]
  return <div className="grid min-w-0 gap-4">
    <AiUsageSummary total={total} />
    <Table label={t('ai.usageBreakdown')} columns={columns} rows={rows}
      getRowKey={row => JSON.stringify([row.key, row.model])} empty={t('ai.usageEmpty')} stack className="min-w-0 tabular-nums" />
    {truncated && <p className="m-0 text-sm text-(--wf-color-muted)">{t('ai.usageTruncated')}</p>}
  </div>
}

export default function AiUsageSettings() {
  const { t } = useMessages()
  const api = useApi()
  const [period, setPeriod] = useState(() => new Date().toISOString().slice(0, 7))
  const [group, setGroup] = useState<AiUsageGroup>('feature')
  const load = useCallback((signal: AbortSignal) => api.tenantAiUsageReport({ period, group }, signal), [api, period, group])
  const [state, retry] = useResource(load)
  return <div className="grid min-w-0 gap-4">
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div className="grid gap-1">
        <div className={styles.formCrumbs}><Link href="/admin/settings/ai">{t('navigation.ai')}</Link></div>
        <PageHeading>{t('ai.usageTitle')}</PageHeading>
      </div>
      <AiUsageMonth period={period} onChange={setPeriod} />
    </div>
    <Tabs.Root value={group} onValueChange={value => {
      const selected = groups.find(item => item === value)
      if (selected) setGroup(selected)
    }}>
      <Tabs.List aria-label={t('ai.usageBreakdown')}>{groups.map(value => <Tabs.Trigger key={value} value={value}>
        {t(`ai.usageGroup.${value}`)}
      </Tabs.Trigger>)}</Tabs.List>
      <Tabs.Content value={group} className="mt-3 min-w-0">
        {state.kind === 'ready' && state.value.period === period && state.value.group === group
          ? <ActivityReport report={state.value} /> : state.kind === 'error'
            ? <div className="grid justify-items-start gap-2"><RequestError error={state.error} />
              <Button variant="secondary" onClick={retry}>{t('app.retry')}</Button></div>
            : <p role="status">{t('app.loading')}</p>}
      </Tabs.Content>
    </Tabs.Root>
  </div>
}
