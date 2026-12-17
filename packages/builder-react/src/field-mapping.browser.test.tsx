import { newBuilderNode, parseBuilderField, sensitiveTextFields } from '@wrongform/builder-core'
import type { FormSchema, Node, Op } from '@wrongform/builder-core'
import { checkoutFieldMappingSchema, paymentFieldPropsSchema } from '@wrongform/plugin-sdk/client'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page } from 'vitest/browser'
import '@wrongform/ui/tokens.css'
import '@wrongform/ui/styles.css'
import { FieldOptions } from './field-options.js'

const propsSchema = paymentFieldPropsSchema.extend({
  checkoutFields: checkoutFieldMappingSchema.meta({
    title: 'Buyer details', 'x-wrongform-ui': 'field-mapping', 'x-wrongform-fields': {
      buyer_name: { en: 'First name' }, email: { en: 'Email' },
    },
  }).exactOptional(),
})
const paymentField = parseBuilderField({
  id: 'payment-demo/payment', version: 1, label: { en: 'Payment' },
  defaultProps: { amount: 'money(5, "TRY")', description: { en: 'Fee' }, mode: 'capture' },
  propsSchema: propsSchema.toJSONSchema(),
}) ?? expect.unreachable('Expected payment field metadata')
const payment = newBuilderNode(paymentField, 'en')
const source = { kind: 'field', type: 'sample/text', typeVersion: 1, props: {}, sensitive: true, layout: { span: 12 } } as const
const nodes: Node[] = [
  { ...source, id: 'nd_01', key: 'name', label: { en: 'Customer name' } },
  { ...source, id: 'nd_02', key: 'email', label: { en: 'Customer email' } },
  { ...source, id: 'nd_03', key: 'public_name', label: { en: 'Public name' }, sensitive: false },
  { ...source, id: 'nd_04', key: 'amount', label: { en: 'Amount' }, type: 'sample/number' },
  { ...source, id: 'nd_05', key: 'repeated', label: { en: 'Repeating name' } },
  { id: 'nd_06', kind: 'repeat', type: 'core-fields/repeat', typeVersion: 1, props: {}, layout: { span: 12 },
    key: 'repeat', children: ['nd_05'] },
]
const schema: FormSchema = {
  schemaVersion: 1, nodes: Object.fromEntries([...nodes, payment].map(node => [node.id, node])), variables: [], plugins: {},
  pages: [{ id: 'pg_01', children: ['nd_01', 'nd_02', 'nd_03', 'nd_04', 'nd_06', payment.id] }],
  settings: {
    defaultLocale: 'en', locales: ['en'], mode: 'single',
    saveAndResume: { enabled: false, emailLink: false, ttlDays: 30 }, limits: { onePer: 'none' },
    antiAbuse: { pow: 'off', honeypot: true, minFillSeconds: 0 }, statuses: [], analytics: { enabled: false },
  },
  print: { paper: 'A4', orientation: 'portrait', marginsMm: { top: 15, right: 15, bottom: 15, left: 15 }, showEmpty: false, showQr: false },
  submit: { confirmation: { kind: 'message', title: { en: 'Done' }, body: { en: '' }, showPdfDownload: false, showEditLink: false } },
}
const registry = {
  fields: new Map([
    ['sample/text', { exprType: 'string' as const }],
    ['sample/number', { exprType: 'number' as const }],
  ]),
  functions: new Map(),
}

test('maps eligible buyer fields by ID and reopens the mapping after a label change', async () => {
  await page.viewport(390, 844)
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  const save = vi.fn<(ops: readonly Op[]) => void>()
  function render(current: Node, draft: FormSchema) {
    const options = sensitiveTextFields(draft, registry).map(node => ({ value: node.id, label: node.label?.en ?? node.key }))
    flushSync(() => root.render(<FieldOptions node={current} definition={{ kind: 'field', propsSchema }} properties={paymentField.properties ?? []}
      locale="en" fieldData={undefined} references={() => []} sensitiveFieldOptions={options} t={key => key}
      planOptions={props => ({ ops: [{ kind: 'node.set', nodeId: current.id, path: ['props'], value: props }] })} save={save} />))
  }
  try {
    render(payment, schema)
    const group = page.getByRole('group', { name: 'Buyer details' })
    await group.getByRole('combobox', { name: 'First name' }).click()
    await expect.element(page.getByRole('option', { name: 'Public name' })).not.toBeInTheDocument()
    await expect.element(page.getByRole('option', { name: 'Amount' })).not.toBeInTheDocument()
    await expect.element(page.getByRole('option', { name: 'Repeating name' })).not.toBeInTheDocument()
    await page.getByRole('option', { name: 'Customer name' }).click()
    await group.getByRole('combobox', { name: 'Email' }).click()
    await page.getByRole('option', { name: 'Customer email' }).click()
    await page.getByRole('button', { name: 'builder.applyOptions' }).click()
    const saved = { buyer_name: 'nd_01', email: 'nd_02' }
    expect(save).toHaveBeenCalledWith(
      [{ kind: 'node.set', nodeId: payment.id, path: ['props'], value: { ...payment.props, checkoutFields: saved } }],
      'builder.applyOptions',
    )
    const renamed = nodes[0] ?? expect.unreachable()
    const updated = { ...payment, props: { ...payment.props, checkoutFields: saved } }
    render(updated, { ...schema, nodes: { ...schema.nodes, [renamed.id]: { ...renamed, label: { en: 'Billing contact' } } } })
    await expect.element(group.getByRole('combobox', { name: 'First name' })).toHaveTextContent('Billing contact')
    const { nd_02: omitted, ...remaining } = schema.nodes
    expect(omitted?.id).toBe('nd_02')
    render(updated, { ...schema, nodes: remaining })
    await expect.element(group.getByRole('combobox', { name: 'Email' })).toHaveTextContent('builder.checkoutFieldMappingUnavailable')
  } finally { root.unmount(); host.remove() }
})
