import type { FieldRendererProps } from '@wrongform/plugin-sdk/client'
import { useState } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { NumberControl } from './number-control.js'
import { numberField } from './types/number.js'

const props = numberField.propsSchema.parse({ min: 0, max: 2_000, step: 0.1, unit: 'kg', thousandsSeparator: true })
const state = { visible: true, enabled: true, readonly: false, required: true, value: null, issues: [] }

function Sample({ mode }: Pick<FieldRendererProps<unknown, number>, 'mode'>) {
  const [value, setValue] = useState<number | null>(1234.5)
  return <main>
    <label htmlFor="amount" id="amount-label">Weight</label>
    <NumberControl state={state} mode={mode} locale="en" t={key => key} value={value} onChange={setValue} onBlur={() => {}}
      node={{ id: 'nd_01', kind: 'field', type: 'core-fields/number', typeVersion: 1, props, layout: { span: 12 }, key: 'amount' }}
      props={props} ids={{ input: 'amount', label: 'amount-label', description: 'amount-help', error: 'amount-error' }}
      control={{ required: true, 'aria-describedby': 'amount-help' }} uploads={{ async upload() { throw new Error('No file field') } }}
      dataSource={async () => []} />
    <p id="amount-help">Package weight.</p>
    <button type="button">Next</button>
  </main>
}

test('preserves the number while showing localized grouping, unit and keyboard editing', async () => {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  try {
    flushSync(() => root.render(<Sample mode="fill" />))
    const weight = page.getByRole('spinbutton', { name: 'Weight' })
    await expect.element(weight).toHaveValue('1,234.5')
    await expect.element(weight).toHaveAccessibleDescription('Package weight. kg')
    await userEvent.tab()
    await expect.element(weight).toHaveFocus()
    await expect.element(weight).toHaveAttribute('type', 'number')
    await expect.element(weight).toHaveValue(1234.5)
    await weight.fill('1500.4')
    await userEvent.tab()
    await expect.element(weight).toHaveValue('1,500.4')
    await expect.element(weight).toHaveAttribute('aria-valuenow', '1500.4')
    flushSync(() => root.render(<Sample mode="readonly" />))
    await expect.element(weight).toHaveAttribute('readonly')
    await expect.element(weight).toHaveValue('1,500.4')
  } finally { root.unmount(); host.remove() }
})
