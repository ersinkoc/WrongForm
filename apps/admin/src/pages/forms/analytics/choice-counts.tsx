import { useMessages } from '../../../i18n.js'

export function ChoiceCounts({ choices, bars = true }: {
  readonly choices: readonly { readonly count: number | null; readonly label: string }[]
  readonly bars?: boolean
}) {
  const { t, locale } = useMessages()
  const number = new Intl.NumberFormat(locale)
  const peak = Math.max(1, ...choices.map(({ count }) => count ?? 0))
  return <>
    <ul className="m-0 grid list-none gap-3 p-0">
      {choices.map(({ count, label }, index) => <li key={index} className="grid gap-1">
        <div className="flex items-start justify-between gap-4">
          <span className="min-w-0 break-words text-sm font-medium">{label}</span>
          <span className="shrink-0 text-sm tabular-nums">{count === null ? t('analytics.masked') : number.format(count)}</span>
        </div>
        {bars && count !== null && <div aria-hidden="true" className="h-1.5 rounded-full bg-(--wf-color-background)">
          <div className="h-full rounded-full bg-(--wf-color-primary)" style={{ width: count * 100 / peak + '%' }} />
        </div>}
      </li>)}
    </ul>
    {choices.some(({ count }) => count === null) && <p className="m-0 text-sm text-(--wf-color-muted)">{t('analytics.maskingHelp')}</p>}
  </>
}
