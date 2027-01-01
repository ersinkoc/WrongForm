import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { dashboardWidgetResultSchema } from '@wrongform/kernel'
import { chromium } from '@playwright/test'
import { PDFDocument } from 'pdf-lib'
import { expect, test } from 'vitest'
import { buildDashboardReportPrintInput } from '../src/services/forms/dashboard-report-print.js'

test('renders all dashboard widgets as an A4 report with masked values and wide tables', async () => {
  const at = new Date('2026-03-16T08:30:12Z')
  const summary = { from: '2026-02-14', to: '2026-03-15', title: 'Support overview' }
  const input = buildDashboardReportPrintInput('Operations <Weekly>', at, 'en', [
    { ...summary, kind: 'metric', metric: 'submissions', value: 7 },
    { ...summary, kind: 'series', metric: 'views', points: [{ day: '2026-03-14', value: 311 }] },
    { ...summary, kind: 'funnel', totals: { views: 113, starts: 17, submissions: 7 } },
    { title: 'Feedback', kind: 'distribution', fieldId: 'nd_urgency', fieldLabel: 'Urgency', version: 1, chart: 'bar',
      multiple: false, choices: [{ label: 'Urgent', count: 6 }, { label: 'Routine', count: null }] },
    { title: 'Approvals', kind: 'workflow', name: 'Finance workflow', version: 1, from: at.toISOString(), asOf: at.toISOString(),
      steps: [{ id: 'st_finance', name: 'Finance review', completed: 14, measured: 10, averageMs: 2000, medianMs: 1800,
        approved: 11, rejected: 3, deadlines: 10, breaches: 1, waiting: 5, waitingUnderHour: 2, waitingUnderDay: 1, waitingDayOrMore: 2 }] },
    { title: 'Support queue', kind: 'saved-view', name: 'Open requests', formId: 'fixture', viewId: 'fixture', hasMore: true, statuses: [],
      columns: [{ field: 'status', kind: 'text' }], rows: [{ id: 'fixture', number: 31, cells: { status: 'In progress', secret: 'private value' },
        truncatedColumns: [] }] },
    { title: 'Volume by region', kind: 'ask', question: 'Where do requests come from?', chart: 'table', formTitle: 'Support overview',
      columns: Array.from({ length: 7 }, (_, index) => ({ key: String(index), label: 'Region ' + (index + 1), role: 'metric' })),
      rows: [{ '0': 844, '6': 455, secret: 'private value' }], suppressed: true },
    { kind: 'extension', title: 'Team <note>', summary: 'Review on Friday', data: { detail: 'browser-only value' } },
    null,
  ])
  expect(input.html).toContain('Operations &lt;Weekly&gt;')
  expect(input.html).toContain('Team &lt;note&gt;')
  const browser = await chromium.launch()
  let bytes: Buffer
  try {
    const page = await browser.newPage({ javaScriptEnabled: false, offline: true })
    await page.setContent(input.html)
    bytes = await page.pdf({ format: input.paper, landscape: true, printBackground: true,
      margin: { top: '14mm', right: '14mm', bottom: '14mm', left: '14mm' } })
  } finally { await browser.close() }
  const pdf = await PDFDocument.load(bytes, { updateMetadata: false })
  expect(input.metadataAt).toBe(at.toISOString())
  for (const page of pdf.getPages()) {
    expect(page.getWidth()).toBeCloseTo(842, -1)
    expect(page.getHeight()).toBeCloseTo(595, -1)
  }
  const output = promisify(execFile)('pdftotext', ['-layout', '-', '-'], { timeout: 5000 })
  output.child.stdin?.on('error', () => {})
  output.child.stdin?.end(bytes)
  const { stdout } = await output
  for (const value of ['Operations <Weekly>', 'Support overview', '311', '113', 'Urgency', 'Hidden for privacy', 'Finance review',
    'Open requests', 'In progress', 'Volume by region', 'Region 7', '455', 'Review on Friday', 'Widget unavailable']) expect(stdout).toContain(value)
  expect(stdout).not.toContain('private value')
  expect(stdout).not.toContain('browser-only value')
}, 15_000)

test('accepts JSON dashboard extensions and bounds their encoded size', () => {
  const result = { kind: 'extension', title: 'Team note', summary: 'Weekly review' }
  expect(dashboardWidgetResultSchema.safeParse({ ...result, data: { rows: ['Review', 5] } }).success).toBe(true)
  expect(dashboardWidgetResultSchema.safeParse(result).success).toBe(false)
  expect(dashboardWidgetResultSchema.safeParse({ ...result, data: 'ü'.repeat(16_384) }).success).toBe(false)
})

test('prints the names of chosen options and keeps removed ones', () => {
  const input = buildDashboardReportPrintInput('Leave', new Date('2026-12-01T00:00:00Z'), 'tr', [{
    kind: 'saved-view', formId: 'frm_00000000000000000000000001', viewId: 'svw_00000000000000000000000001', title: 'Leave', name: 'Recent',
    hasMore: false, statuses: [],
    columns: [{ field: 'number', kind: 'number' }, { field: 'values.leave', kind: 'textList', label: { en: 'Leave type' },
      options: [{ value: 'annual', label: { en: 'Annual leave', tr: 'Yıllık izin' } }] }],
    rows: [{ id: 'sub_00000000000000000000000001', number: 1, cells: { number: 1, 'values.leave': ['annual', 'older'] }, truncatedColumns: [] }],
  }])
  expect(input.html).toContain('Yıllık izin, older')
})
