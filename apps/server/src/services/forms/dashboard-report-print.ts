import { escapeHtml } from '@oxog/strkit'
import { resolveText, WfError } from '@wrongform/kernel'
import type { DashboardWidgetResult } from '@wrongform/kernel'

const english = {
  report: 'Dashboard report', unavailable: 'Widget unavailable', empty: 'No data to display', masked: 'Hidden for privacy',
  more: 'More responses are available in the saved view.', truncated: 'Open the saved view for the full value',
  views: 'Views', starts: 'Starts', submissions: 'Submissions', date: 'Date', step: 'Step',
  completed: 'Completed', approved: 'Approved', rejected: 'Rejected', waiting: 'Waiting', breaches: 'Past deadline',
  number: 'Response', choice: 'Choice', count: 'Count', status: 'Status', createdAt: 'Created', updatedAt: 'Updated',
  respondentEmail: 'Respondent email', assigneeId: 'Assignee', tags: 'Tags',
}
const turkish: typeof english = {
  report: 'Pano raporu', unavailable: 'Bileşen kullanılamıyor', empty: 'Gösterilecek veri yok', masked: 'Gizlilik nedeniyle gizlendi',
  more: 'Kayıtlı görünümde daha fazla yanıt var.', truncated: 'Tam değeri görmek için kayıtlı görünümü açın',
  views: 'Görüntüleme', starts: 'Başlangıç', submissions: 'Yanıt', date: 'Tarih', step: 'Adım',
  completed: 'Tamamlanan', approved: 'Onaylanan', rejected: 'Reddedilen', waiting: 'Bekleyen', breaches: 'Süresi aşılan',
  number: 'Yanıt', choice: 'Seçenek', count: 'Sayı', status: 'Durum', createdAt: 'Oluşturulma', updatedAt: 'Güncellenme',
  respondentEmail: 'Yanıtlayan e-posta adresi', assigneeId: 'Atanan kişi', tags: 'Etiketler',
}
const metrics = ['views', 'starts', 'submissions'] as const
const css = `
  body { margin: 0; color: #172235; font: 10pt/1.45 system-ui, sans-serif; print-color-adjust: exact; }
  header { border-bottom: 2px solid #264cad; padding: 0 0 12pt; margin-bottom: 18pt; }
  header p { color: #42526b; margin: 0; }
  h1 { font-size: 23pt; margin: 4pt 0; }
  h2 { font-size: 15pt; margin: 0 0 3pt; break-after: avoid; }
  p { margin: 4pt 0; }
  section { border-top: 1px solid #cdd8e9; margin: 0 0 16pt; padding-top: 10pt; }
  .metric { font-size: 22pt; font-weight: 650; color: #264cad; }
  .period { color: #42526b; }
  table { width: 100%; table-layout: fixed; border-collapse: collapse; margin: 7pt 0 12pt; }
  th, td { padding: 5pt 7pt; border-bottom: 1px solid #dfe6f2; text-align: start; vertical-align: top; }
  th { background: #eaf0fb; }
  tr { break-inside: avoid; }
  body { overflow-wrap: anywhere; }
`

function text(value: string) {
  return escapeHtml(value.length > 240 ? value.slice(0, 239) + '…' : value)
}

function cell(value: unknown, number: Intl.NumberFormat): string {
  if (typeof value === 'string') return value || '—'
  if (typeof value === 'number') return number.format(value)
  if (typeof value === 'boolean') return String(value)
  if (Array.isArray(value)) return value.map(item => cell(item, number)).join(', ') || '—'
  if (typeof value === 'object' && value !== null && 'name' in value && typeof value.name === 'string') return value.name
  return '—'
}

function table(headers: readonly string[], rows: readonly (readonly string[])[], empty: string) {
  if (!rows.length) return `<p>${text(empty)}</p>`
  return `<table><thead><tr>${headers.map(label => `<th scope="col">${text(label)}</th>`).join('')}</tr></thead>
    <tbody>${rows.map(row => `<tr>${row.map(value => `<td>${text(value)}</td>`).join('')}</tr>`).join('')}</tbody></table>`
}

function groupedTable<Column, Row>(columns: readonly Column[], rows: readonly Row[], label: (column: Column) => string,
  value: (row: Row, column: Column) => string, copy: typeof english, rowNumber: (row: Row, index: number) => string, rowLabel = '#') {
  if (!rows.length) return `<p>${text(copy.empty)}</p>`
  const groups = []
  for (let offset = 0; offset < columns.length; offset += 5) {
    const group = columns.slice(offset, offset + 5)
    groups.push(table([rowLabel, ...group.map(label)], rows.map((row, index) =>
      [rowNumber(row, index), ...group.map(column => value(row, column))]), copy.empty))
  }
  return groups.join('')
}

function widget(result: DashboardWidgetResult, locale: string, copy: typeof english, number: Intl.NumberFormat) {
  const format = (value: number) => number.format(value)
  const period = (from: string, to: string) => `<p class="period">${text(from.slice(0, 10))} – ${text(to.slice(0, 10))}</p>`
  switch (result.kind) {
    case 'extension': return `<h2>${text(result.title)}</h2><p>${text(result.summary)}</p>`
    case 'metric':
      return `<h2>${text(result.title)} · ${text(copy[result.metric])}</h2>${period(result.from, result.to)}<p class="metric">${text(format(result.value))}</p>`
    case 'series':
      return `<h2>${text(result.title)} · ${text(copy[result.metric])}</h2>${period(result.from, result.to)}
        ${table([copy.date, copy[result.metric]], result.points.map(point => [point.day, format(point.value)]), copy.empty)}`
    case 'funnel':
      return `<h2>${text(result.title)}</h2>${period(result.from, result.to)}
        ${table(metrics.map(metric => copy[metric]), [metrics.map(metric => format(result.totals[metric]))], copy.empty)}`
    case 'distribution':
      return `<h2>${text(result.title)} · ${text(result.fieldLabel)}</h2>
        ${table([copy.choice, copy.count], result.choices.map(({ label, count }) => [label, count === null ? copy.masked : format(count)]), copy.empty)}`
    case 'workflow':
      return `<h2>${text(result.title)} · ${text(result.name)}</h2>${period(result.from, result.asOf)}
        ${table([copy.step, copy.completed, copy.approved, copy.rejected, copy.waiting, copy.breaches], result.steps.map(step =>
          [step.name, format(step.completed), format(step.approved), format(step.rejected), format(step.waiting), format(step.breaches)]), copy.empty)}`
    case 'ask':
      return `<h2>${text(result.title)}</h2><p>${text(result.formTitle)} · ${text(result.question)}</p>
        ${groupedTable(result.columns, result.rows, column => column.label, (row, column) =>
          cell(Object.hasOwn(row, column.key) ? row[column.key] : undefined, number), copy, (_, index) => format(index + 1))}
        ${result.suppressed ? `<p>${text(copy.masked)}</p>` : ''}`
    case 'saved-view': {
      const columns = result.columns.filter(column => column.field !== 'number')
      return `<h2>${text(result.name)}</h2><p>${text(result.title)}</p>
        ${columns.length ? groupedTable(columns, result.rows, column => {
          const label = column.label && resolveText(column.label, locale, 'en')
          return label || Object.entries(copy).find(([key]) => key === column.field)?.[1] || column.field
        }, (row, column) => {
          if (row.truncatedColumns.includes(column.field)) return copy.truncated
          const value = Object.hasOwn(row.cells, column.field) ? row.cells[column.field] : undefined
          const status = column.field === 'status' && result.statuses.find(item => item.key === value)
          if (status) return resolveText(status.label, locale, 'en') || cell(value, number)
          const choice = (item: unknown) => {
            const option = column.options?.find(({ value }) => value === item)
            return (option && resolveText(option.label, locale, 'en')) || item
          }
          return cell(Array.isArray(value) ? value.map(choice) : choice(value), number)
        }, copy, row => format(row.number), copy.number) : table([copy.number], result.rows.map(row => [format(row.number)]), copy.empty)}
        ${result.hasMore ? `<p>${text(copy.more)}</p>` : ''}`
    }
  }
}

export function buildDashboardReportPrintInput(name: string, at: Date, locale: string, widgets: readonly (DashboardWidgetResult | null)[]) {
  const language = locale.toLowerCase().split('-')[0] === 'tr' ? 'tr' : 'en'
  const copy = language === 'tr' ? turkish : english
  const number = new Intl.NumberFormat(language)
  const timestamp = new Intl.DateTimeFormat(language, { dateStyle: 'long', timeStyle: 'short', timeZone: 'UTC' }).format(at)
  let html = `<!doctype html><html lang="${language}"><head><meta charset="utf-8"><title>${text(name)}</title>
    <style>${css}</style></head><body><header><p>${text(copy.report)}</p><h1>${text(name)}</h1><p>${text(timestamp)} UTC</p></header>`
  const closing = '</body></html>'
  for (const result of widgets) {
    html += `<section>${result ? widget(result, locale, copy, number) : `<h2>${text(copy.unavailable)}</h2>`}</section>`
    if (html.length + closing.length > 2_000_000) throw new WfError('dashboard.report_too_large', 'The dashboard exceeds the PDF renderer limit')
  }
  if (!widgets.length) html += `<p>${text(copy.empty)}</p>`
  return { html: html + closing, assets: {}, paper: 'A4' as const, orientation: 'landscape' as const,
    marginsMm: { top: 14, right: 14, bottom: 14, left: 14 }, metadataAt: at.toISOString() }
}
