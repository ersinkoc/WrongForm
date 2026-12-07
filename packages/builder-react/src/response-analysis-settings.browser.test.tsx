import { apply } from '@wrongform/builder-core'
import type { FormSchema, Node, Op } from '@wrongform/builder-core'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page } from 'vitest/browser'
import '@wrongform/ui/tokens.css'
import '@wrongform/ui/styles.css'
import { FormSettings } from './form-settings.js'
import type { ResponseAnalysisRegistry } from './response-analysis-settings.js'

const nodes: Node[] = [
  { id: 'nd_01', kind: 'field', type: 'sample/text', typeVersion: 1, props: {}, key: 'story', label: { en: 'Customer message' }, layout: { span: 12 } },
  { id: 'nd_02', kind: 'field', type: 'sample/number', typeVersion: 1, props: {}, key: 'quantity', label: { en: 'Quantity' }, layout: { span: 12 } },
]
const baseline: FormSchema = {
  schemaVersion: 1, nodes: Object.fromEntries(nodes.map(node => [node.id, node])), variables: [], plugins: {},
  pages: [{ id: 'pg_01', children: nodes.map(node => node.id) }],
  settings: {
    defaultLocale: 'en', locales: ['en'], mode: 'single',
    saveAndResume: { enabled: false, emailLink: false, ttlDays: 30 }, limits: { onePer: 'none' },
    antiAbuse: { pow: 'off', honeypot: true, minFillSeconds: 0 }, statuses: [], analytics: { enabled: false },
    ai: { extract: [{ name: 'invoice', sourceFileKey: 'file', targets: [{ key: 'story' }], autoRun: false, autoApply: false }] },
  },
  print: { paper: 'A4', orientation: 'portrait', marginsMm: { top: 15, right: 15, bottom: 15, left: 15 }, showEmpty: false, showQr: false },
  submit: { confirmation: { kind: 'message', title: { en: 'Done' }, body: { en: '' }, showPdfDownload: false, showEditLink: false } },
}
const registry: ResponseAnalysisRegistry = { fields: new Map([
  ['sample/text', { exprType: 'string', kind: 'field', version: 1 }],
  ['sample/number', { exprType: 'number', kind: 'field', version: 1 }],
]) }

function mount(schema = baseline) {
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  const save = vi.fn<(operations: readonly Op[], label: string) => void>()
  function render(draft: FormSchema) {
    flushSync(() => root.render(<FormSettings schema={draft} latestSchema={() => draft} scope={undefined} checkPrintLabel={() => true}
      locale="en" label={node => node.label?.en ?? ''} t={(key, parameters) => parameters?.number ? `${key} ${parameters.number}` : key}
      responseAnalysisRegistry={registry} save={save} />))
  }
  render(schema)
  return { render, save, dispose() { root.unmount(); host.remove() } }
}

async function openAnalysis() {
  await page.getByRole('button', { name: 'builder.formSettings' }).click()
  await page.getByRole('tab', { name: 'builder.responseAnalysis', exact: true }).click()
}

test('configures response analysis on a small screen and writes a valid draft operation', async () => {
  await page.viewport(390, 844)
  const view = mount()
  try {
    await openAnalysis()
    const save = page.getByRole('button', { name: 'builder.responseAnalysisSave' })
    await expect.element(save).toBeDisabled()
    await page.getByRole('switch', { name: 'builder.responseAnalysisSummaryOn' }).click()
    const summary = page.getByRole('group', { name: 'builder.responseAnalysisSummarySources' })
    await expect.element(summary.getByRole('checkbox', { name: 'Quantity' })).not.toBeInTheDocument()
    await summary.getByRole('checkbox', { name: 'Customer message' }).click()
    await page.getByRole('spinbutton', { name: 'builder.responseAnalysisMaxWords' }).fill('40')
    await page.getByRole('checkbox', { name: 'builder.responseAnalysisAutoSummary' }).click()
    await page.getByRole('switch', { name: 'builder.responseAnalysisClassificationOn' }).click()
    await page.getByRole('group', { name: 'builder.responseAnalysisClassificationSources' }).getByRole('checkbox', { name: 'Customer message' }).click()
    await page.getByRole('button', { name: 'builder.responseAnalysisAddLabel' }).click()
    await page.getByRole('textbox', { name: 'builder.responseAnalysisLabelKey 1' }).fill('billing')
    await expect.element(save).toBeDisabled()
    await page.getByRole('textbox', { name: 'builder.responseAnalysisLabelDescription 1' }).fill('Billing issue')
    await page.getByRole('checkbox', { name: 'builder.responseAnalysisApplyTag' }).click()
    await save.click()
    const [ops, label] = view.save.mock.calls[0] ?? expect.unreachable()
    expect(label).toBe('builder.responseAnalysis')
    expect(ops).toHaveLength(1)
    const operation = apply(baseline, ops[0])
    if (!operation.success) return expect.unreachable()
    expect(operation.data.schema.settings.ai).toEqual({
      extract: baseline.settings.ai?.extract,
      summarize: { sources: ['story'], maxWords: 40, autoRun: true },
      classify: { sources: ['story'], labels: [{ key: 'billing', description: 'Billing issue' }], autoRun: false, applyAsTag: true },
    })
  } finally { view.dispose() }
})

test('reloads a concurrent setting before saving and disables one analysis without altering extraction', async () => {
  const initial = { ...baseline, settings: { ...baseline.settings, ai: {
    ...baseline.settings.ai, summarize: { sources: ['story'], maxWords: 60, autoRun: false },
  } } }
  const concurrent = { ...initial, settings: { ...initial.settings, ai: {
    ...initial.settings.ai, summarize: { ...initial.settings.ai.summarize, maxWords: 30 },
  } } }
  const view = mount(initial)
  try {
    await openAnalysis()
    view.render(concurrent)
    await expect.element(page.getByRole('alert').getByText('builder.responseAnalysisChanged', { exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'builder.responseAnalysisReload' }).click()
    await expect.element(page.getByRole('spinbutton', { name: 'builder.responseAnalysisMaxWords' })).toHaveValue(30)
    await page.getByRole('switch', { name: 'builder.responseAnalysisSummaryOn' }).click()
    await page.getByRole('button', { name: 'builder.responseAnalysisSave' }).click()
    expect(view.save).toHaveBeenCalledExactlyOnceWith([{ kind: 'form.set', path: ['settings', 'ai'], value: baseline.settings.ai }], 'builder.responseAnalysis')
  } finally { view.dispose() }
})
