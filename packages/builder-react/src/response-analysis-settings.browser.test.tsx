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
  { id: 'nd_03', kind: 'field', type: 'sample/file', typeVersion: 1, props: {}, key: 'file', label: { en: 'Invoice attachment' }, layout: { span: 12 } },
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
  ['sample/file', { exprType: { kind: 'list', item: 'file' }, kind: 'field', version: 1 }],
  ['sample/number', { exprType: 'number', kind: 'field', version: 1 }],
]) }

function mount(schema = baseline) {
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  const save = vi.fn<(operations: readonly Op[], label: string) => void>()
  function render(draft: FormSchema) {
    flushSync(() => root.render(<FormSettings schema={draft} latestSchema={() => draft} scope={undefined} checkPrintLabel={() => true}
      locale="en" label={node => node.label?.en ?? ''} t={(key, parameters) => parameters?.number ? `${key} ${parameters.number}` : parameters?.field ? `${key} ${parameters.field}` : key}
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
    const documents = page.getByRole('group', { name: 'builder.responseAnalysisSummaryDocuments' })
    await expect.element(documents.getByRole('checkbox', { name: 'Customer message' })).not.toBeInTheDocument()
    await documents.getByRole('checkbox', { name: 'Invoice attachment' }).click()
    await expect.element(save).toBeEnabled()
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
      summarize: { sources: ['story'], documentSources: ['file'], maxWords: 40, autoRun: true },
      classify: { sources: ['story'], labels: [{ key: 'billing', description: 'Billing issue' }], autoRun: false, applyAsTag: true },
    })
  } finally { view.dispose() }
})

test('keeps the save action reachable while long analysis settings scroll', async () => {
  await page.viewport(390, 590)
  const view = mount()
  try {
    await openAnalysis()
    const save = page.getByRole('button', { name: 'builder.responseAnalysisSave' })
    const dialog = page.getByRole('dialog').element()
    const visibleAction = () => {
      const button = save.element()
      const bounds = button.getBoundingClientRect()
      const target = document.elementFromPoint(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2)
      return button.contains(target)
    }
    await page.getByRole('switch', { name: 'builder.responseAnalysisSummaryOn' }).click()
    await page.getByRole('group', { name: 'builder.responseAnalysisSummarySources' }).getByRole('checkbox', { name: 'Customer message' }).click()
    await expect.element(save).toBeEnabled()
    await expect.poll(visibleAction).toBe(true)
    const initialY = save.element().getBoundingClientRect().y
    const bottom = page.getByRole('button', { name: 'builder.responseAnalysisAddExtraction' }).element()
    bottom.scrollIntoView({ block: 'center' })
    await expect.poll(visibleAction).toBe(true)
    expect(save.element().getBoundingClientRect().y).toBe(initialY)
    expect(dialog.scrollTop).toBe(0)
    await save.click()
    expect(view.save).toHaveBeenCalledOnce()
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


test('adds a document plan with a verified field source and review as the default', async () => {
  const view = mount()
  try {
    await openAnalysis()
    const save = page.getByRole('button', { name: 'builder.responseAnalysisSave' })
    await page.getByRole('button', { name: 'builder.responseAnalysisAddExtraction' }).click()
    const panel = page.getByRole('region', { name: 'builder.responseAnalysisExtractionNumber 2' })
    await expect.element(save).toBeDisabled()
    await panel.getByRole('textbox', { name: 'builder.responseAnalysisExtractionName' }).fill('shipment')
    await panel.getByRole('combobox', { name: 'builder.responseAnalysisExtractionSource' }).click()
    await page.getByRole('option', { name: 'Invoice attachment' }).click()
    await panel.getByRole('checkbox', { name: 'Quantity' }).click()
    await expect.element(panel.getByRole('checkbox', { name: 'Invoice attachment' })).not.toBeInTheDocument()
    await panel.getByRole('textbox', { name: 'builder.responseAnalysisExtractionInstruction Quantity' }).fill('Read the declared total')
    await expect.element(panel.getByRole('checkbox', { name: 'builder.responseAnalysisAutoApply' })).not.toBeChecked()
    await expect.element(panel.getByRole('checkbox', { name: 'builder.responseAnalysisAutoExtract' })).not.toBeChecked()
    await panel.getByRole('checkbox', { name: 'builder.responseAnalysisAutoExtract' }).click()
    await save.click()
    const [ops] = view.save.mock.calls[0] ?? expect.unreachable()
    const applied = apply(baseline, ops[0])
    if (!applied.success) return expect.unreachable()
    expect(applied.data.schema.settings.ai?.extract).toEqual([
      ...(baseline.settings.ai?.extract ?? []), { name: 'shipment', sourceFileKey: 'file', autoRun: true, autoApply: false,
        targets: [{ key: 'quantity', instruction: 'Read the declared total' }] },
    ])
  } finally { view.dispose() }
})
