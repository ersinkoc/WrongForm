import { textSchema } from '@wrongform/builder-core'
import type { FieldNode, FormSchema, NodeRegistry, Transaction } from '@wrongform/builder-core'
import { valueSchema } from '@wrongform/plugin-sdk/client'
import { createClientFieldRegistry } from '@wrongform/renderer'
import { Input } from '@wrongform/ui'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import '@wrongform/ui/tokens.css'
import '@wrongform/ui/styles.css'
import { GhostReview } from './ghost-review.js'

const name: FieldNode = {
  id: 'nd_01', kind: 'field', type: 'sample/input', typeVersion: 1, key: 'name', label: { en: 'Name' },
  props: {}, layout: { span: 12 },
}
const department: FieldNode = { ...name, id: 'nd_02', key: 'department', label: { en: 'Department' } }
const original: FormSchema = {
  schemaVersion: 1,
  settings: {
    defaultLocale: 'en', locales: ['en'], mode: 'single',
    saveAndResume: { enabled: false, emailLink: false, ttlDays: 30 }, limits: { onePer: 'none' },
    antiAbuse: { pow: 'off', honeypot: true, minFillSeconds: 0 },
    statuses: [{ key: 'new', label: { en: 'New' }, color: 'blue', final: false }], analytics: { enabled: false },
  },
  pages: [{ id: 'pg_01', children: [name.id] }], nodes: { nd_01: name }, variables: [],
  print: { paper: 'A4', orientation: 'portrait', marginsMm: { top: 15, right: 15, bottom: 15, left: 15 },
    showEmpty: false, showQr: false },
  submit: { confirmation: { kind: 'message', title: { en: 'Thank you' }, body: { en: '' },
    showPdfDownload: false, showEditLink: false } },
  plugins: {},
}
const preview: FormSchema = { ...original, pages: [{ id: 'pg_01', children: [department.id] }],
  nodes: { nd_02: { ...department, label: { en: 'Department name' } } } }
const transaction: Transaction = { txId: 'original-transaction', baseRev: 12, source: 'ai', label: 'Ask for department', ops: [
  { opId: 'add-department', op: { kind: 'node.insert', node: department, parent: { page: 'pg_01' }, descendants: [], index: 0 } },
  { opId: 'label-department', op: { kind: 'node.set', nodeId: department.id, path: ['label', 'en'], value: 'Department name' } },
  { opId: 'remove-name', op: { kind: 'node.delete', nodeId: name.id } },
] }

function mount(canApply: boolean) {
  const host = document.createElement('main')
  host.style.inlineSize = 'min(100%, 356px)'
  document.body.append(host)
  const root = createRoot(host)
  const registry: NodeRegistry = () => ({ kind: 'field', propsSchema: textSchema })
  const fieldRegistry = createClientFieldRegistry()
  fieldRegistry.fields('sample').register({
    name: 'input', kind: 'field', version: 1, category: 'basic', icon: 'text', label: { en: 'Input' },
    propsSchema: textSchema, defaultProps: {}, valueSchema: () => valueSchema, exprType: 'string',
    ai: { description: 'Text input' },
  })
  fieldRegistry.fields('sample').registerRenderer('input', ({ ids }) => <Input id={ids.input} aria-labelledby={ids.label} readOnly />)
  const onApply = vi.fn<(tx: Transaction) => void>()
  flushSync(() => root.render(<GhostReview proposal={{ original, preview, transaction }} registry={registry}
    engineRegistry={{ fields: new Map([['sample/input', { exprType: 'string' }]]), functions: new Map() }}
    fieldRegistry={fieldRegistry} t={(key, params) => params ? `${key} ${params.selected}/${params.total}` : key}
    {...canApply && { onApply }} />))
  return { host, onApply, dispose() { root.unmount(); host.remove() } }
}

test('compares marked fields and applies only selected valid operations at the source revision', async () => {
  const view = mount(true)
  try {
    await expect.element(page.getByRole('tab', { name: 'builder.aiReview.proposed' })).toHaveAttribute('aria-selected', 'true')
    await expect.element(page.getByText('form.designGhost.added')).toBeVisible()
    await page.getByRole('tab', { name: 'builder.aiReview.proposed' }).click()
    await userEvent.keyboard('{ArrowLeft}')
    await expect.element(page.getByText('form.designGhost.removed')).toBeVisible()

    const insert = page.getByRole('checkbox', { name: /builder\.aiReview\.op\.node\.insert/ })
    const control = insert.element()
    if (control instanceof HTMLElement) control.focus()
    await userEvent.keyboard(' ')
    await expect.element(insert).not.toBeChecked()
    await expect.element(page.getByRole('alert')).toHaveTextContent('builder.aiReview.selectionInvalid')
    await expect.element(page.getByText(/builder\.aiReview\.targetMissing/)).toBeVisible()
    await expect.element(page.getByRole('button', { name: 'builder.aiReview.applySelected' })).toBeDisabled()
    expect(view.onApply).not.toHaveBeenCalled()

    await page.getByRole('checkbox', { name: /builder\.aiReview\.op\.node\.set/ }).click()
    await page.getByRole('tab', { name: 'builder.aiReview.proposed' }).click()
    await expect.element(page.getByText('form.designGhost.added')).not.toBeInTheDocument()
    expect(view.host.scrollWidth).toBe(view.host.clientWidth)
    await page.getByRole('button', { name: 'builder.aiReview.applySelected' }).click()
    expect(view.onApply).toHaveBeenCalledExactlyOnceWith({
      txId: expect.stringMatching(/^tx_/), label: transaction.label, baseRev: 12, source: 'ai', ops: [transaction.ops[2]],
    })
    expect(view.onApply.mock.calls[0]?.[0].txId).not.toBe(transaction.txId)
  } finally { view.dispose() }
})

test('permits comparison when applying changes is unavailable', async () => {
  const view = mount(false)
  try {
    await expect.element(page.getByRole('button', { name: /builder\.aiReview\.apply/ })).not.toBeInTheDocument()
    await page.getByRole('tab', { name: 'builder.aiReview.original' }).click()
    await expect.element(page.getByText('form.designGhost.removed')).toBeVisible()
  } finally { view.dispose() }
})
