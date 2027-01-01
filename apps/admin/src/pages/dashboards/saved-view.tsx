import type { DashboardSavedView, QueryField } from '@wrongform/sdk'
import { useMessages } from '../../i18n.js'
import { formSavedViewPath, Link } from '../../router.js'
import { answerText, ResponseStatus, useFieldLabel } from '../inbox/response-display.js'

export function SavedViewWidget({ data }: { readonly data: DashboardSavedView }) {
  const { t, locale } = useMessages()
  const label = useFieldLabel()
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' })
  const linkStyle = 'font-medium text-(--wf-color-primary) underline underline-offset-4'
  function cell(row: DashboardSavedView['rows'][number], field: QueryField) {
    const value = row.cells[field]
    if (row.truncatedColumns.includes(field)) {
      return <Link className={linkStyle} href={formSavedViewPath(data.formId, data.viewId, row.id)}>{t('inbox.openValue')}</Link>
    }
    if (field === 'status' && typeof value === 'string') return <ResponseStatus status={value} statuses={data.statuses} />
    if ((field === 'createdAt' || field === 'updatedAt') && typeof value === 'string') {
      return <time dateTime={value}>{date.format(new Date(value))}</time>
    }
    return answerText(value, data.columns.find(column => column.field === field), locale)
  }
  return <section className="grid min-w-0 gap-4">
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <h2 className="m-0 wrap-anywhere text-base font-semibold">{data.name}</h2>
        <p className="m-0 wrap-anywhere text-sm text-(--wf-color-muted)">{data.title}</p>
      </div>
      <Link className={`text-sm ${linkStyle}`} href={formSavedViewPath(data.formId, data.viewId)}>{t('dashboards.openSavedView')}</Link>
    </header>
    {data.rows.length ? <div className="min-w-0 overflow-x-auto" role="region" aria-label={data.name} tabIndex={0}>
      <table className="w-full border-collapse text-start text-sm" aria-label={data.name}>
        <thead><tr className="border-b border-(--wf-color-border) text-(--wf-color-muted)">
          {data.columns.map(column => <th key={column.field} scope="col" className="whitespace-nowrap px-2 py-2 text-start font-medium">
            {label(column.field, column)}
          </th>)}
        </tr></thead>
        <tbody>{data.rows.map(row => <tr key={row.id} className="border-b border-(--wf-color-border) last:border-0">
          {data.columns.map(({ field }) => field === 'number'
            ? <th key={field} scope="row" className="whitespace-nowrap px-2 py-2 text-start">
              <Link className={linkStyle} href={formSavedViewPath(data.formId, data.viewId, row.id)}>{t('inbox.row', { number: row.number })}</Link>
            </th>
            : <td key={field} className="max-w-72 min-w-24 wrap-anywhere px-2 py-2 align-top">{cell(row, field)}</td>)}
        </tr>)}</tbody>
      </table>
    </div> : <p className="m-0 text-sm text-(--wf-color-muted)">{t('dashboards.savedViewEmpty')}</p>}
    {data.hasMore && <p className="m-0 text-xs text-(--wf-color-muted)">{t('dashboards.savedViewRows', { count: data.rows.length })}</p>}
  </section>
}
