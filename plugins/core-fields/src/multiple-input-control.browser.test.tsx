import type { FieldRendererProps } from '@wrongform/plugin-sdk/client'
import { useState } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import '@wrongform/ui/tokens.css'
import '@wrongform/ui/styles.css'
import { MultipleNumberControl, MultipleTextControl } from './multiple-input-control.js'
import { multipleNumberField, multipleTextField } from './types/multiple-input.js'
import type { InputRows } from './types/multiple-input.js'

const textProps = multipleTextField.propsSchema.parse({ rows: [{ value: 'a', label: { en: 'First child' } }, { value: 'b', label: { en: 'Second child' } }] })
const numberProps = multipleNumberField.propsSchema.parse({ rows: [
  { value: 'a', label: { en: 'Apples' }, required: true, min: 1, max: 5, unit: 'kg' }, { value: 'b', label: { en: 'Pears' }, visible: 'extra' }] })
const blurred = vi.fn()

function common(input: string, mode: FieldRendererProps<unknown, unknown>['mode']) {
  return {
    mode, locale: 'en', t: (key: string) => key, onBlur: blurred,
    ids: { input, label: `${input}-label`, description: `${input}-help`, error: `${input}-error` },
    uploads: { async upload(): Promise<never> { throw new Error('No file field') } }, dataSource: async () => [],
  }
}

function Sample({ pears, mode = 'fill' }: { readonly pears: boolean; readonly mode?: 'fill' | 'readonly' }) {
  const [names, setNames] = useState<InputRows<string>>(null)
  const [amounts, setAmounts] = useState<InputRows<number>>(null)
  const state = { visible: true, enabled: true, readonly: false, required: false, value: null }
  const node = { kind: 'field', typeVersion: 1, layout: { span: 12 } } as const
  return <main>
    <p id="names-label">Names</p>
    <MultipleTextControl {...common('names', mode)} state={{ ...state, issues: [] }} props={textProps} value={names}
      onChange={value => setNames(multipleTextField.normalize?.(value, textProps) ?? null)}
      node={{ ...node, id: 'nd_01', type: 'core-fields/multiple-text', key: 'names', props: textProps }} />
    <p id="amounts-label">Quantities</p>
    <MultipleNumberControl {...common('amounts', mode)} props={numberProps} value={amounts}
      state={{ ...state, expressionProps: { 'rows.1.visible': pears }, issues: [{ code: 'x', message: 'x', path: ['amounts', 'a'] }] }}
      onChange={value => setAmounts(multipleNumberField.normalize?.(value, numberProps) ?? null)}
      node={{ ...node, id: 'nd_02', type: 'core-fields/multiple-number', key: 'amounts', props: numberProps }} />
    <output>{JSON.stringify({ names, amounts })}</output>
  </main>
}

test('edits labeled rows, follows row visibility and validates after leaving the group', async () => {
  await page.viewport(360, 800)
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  try {
    flushSync(() => root.render(<Sample pears={false} />))
    const names = page.getByRole('group', { name: 'Names' })
    await names.getByRole('textbox', { name: 'First child' }).click()
    await userEvent.keyboard(' Ada L')
    await expect.element(names.getByRole('textbox', { name: 'First child' })).toHaveValue(' Ada L')
    await userEvent.tab()
    expect(blurred).not.toHaveBeenCalled()
    await userEvent.tab()
    expect(blurred).toHaveBeenCalledOnce()
    const apples = page.getByRole('spinbutton', { name: 'Apples' })
    await expect.element(apples).toHaveFocus()
    await expect.element(apples).toBeRequired()
    await expect.element(apples).toHaveAccessibleDescription('kg')
    await expect.element(apples).toHaveAttribute('aria-invalid', 'true')
    await userEvent.keyboard('3')
    expect(page.getByRole('spinbutton', { name: 'Pears' }).query()).toBeNull()
    flushSync(() => root.render(<Sample pears />))
    await page.getByRole('spinbutton', { name: 'Pears' }).fill('0.5')
    await expect.element(page.getByRole('status')).toHaveTextContent('{"names":{"a":" Ada L","b":null},"amounts":{"a":3,"b":0.5}}')
    expect(host.scrollWidth).toBeLessThanOrEqual(360)
    flushSync(() => root.render(<Sample pears mode="readonly" />))
    await expect.element(apples).toHaveAttribute('readonly')
    await expect.element(names.getByRole('textbox', { name: 'Second child' })).toHaveAttribute('readonly')
  } finally { root.unmount(); host.remove() }
})
