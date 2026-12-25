import type { FieldRendererProps, FieldTypeDef } from '@wrongform/plugin-sdk/client'
import { useState } from 'react'
import type { ComponentType } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import '@wrongform/ui/tokens.css'
import '@wrongform/ui/styles.css'
import { MatrixDualControl, MatrixNumberControl, MatrixTextControl } from './matrix-cells-control.js'
import { MatrixControl } from './matrix-control.js'
import { matrixDualField, matrixNumberField, matrixTextField } from './types/matrix-cells.js'
import { matrixField } from './types/matrix.js'

const rows = [{ value: 'a', label: { en: 'Apples' } }, { value: 'b', label: { en: 'Pears' } }]
const columns = [{ value: 'x', label: { en: 'January' } }, { value: 'y', label: { en: 'February' } }]

function Sample<Props, Value>({ name, type, Control, props }: {
  readonly name: string
  readonly type: FieldTypeDef<Props, Value>
  readonly Control: ComponentType<FieldRendererProps<Props, Value>>
  readonly props: Props
}) {
  const [value, setValue] = useState<Value | null>(null)
  return <section>
    <p id={`${name}-label`}>{name}</p>
    <Control mode="fill" locale="en" t={(key, params) => params ? `${key} ${String(params.row)}` : key} onBlur={() => {}} props={props} value={value}
      ids={{ input: name, label: `${name}-label`, description: `${name}-help`, error: `${name}-error` }}
      state={{ visible: true, enabled: true, readonly: false, required: false, value: null, issues: [{ code: 'x', message: 'x', path: [name, 'a', 'second'] }] }}
      uploads={{ async upload(): Promise<never> { throw new Error('No file field') } }} dataSource={async () => []}
      onChange={next => setValue(type.normalize?.(next, props) ?? null)}
      node={{ kind: 'field', typeVersion: 1, layout: { span: 12 }, id: 'nd_01', type: `core-fields/${type.name}`, key: name, props: {} }} />
    <output data-answer={name}>{JSON.stringify(value)}</output>
  </section>
}

function setup() {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const answer = (name: string) => JSON.parse(host.querySelector(`[data-answer="${name}"]`)?.textContent ?? '') as unknown
  return { host, root, answer, close() { root.unmount(); host.remove() } }
}

test('answers text and number cells in both layouts without overflow', async () => {
  const { host, root, answer, close } = setup()
  const texts = matrixTextField.propsSchema.parse({ rows, columns })
  const numbers = matrixNumberField.propsSchema.parse({ rows: rows.map(row => ({ ...row, required: true, max: 5, unit: 'kg' })), columns, layout: 'columnsFirst' })
  try {
    flushSync(() => root.render(<main>
      <Sample name="texts" type={matrixTextField} Control={MatrixTextControl} props={texts} />
      <Sample name="numbers" type={matrixNumberField} Control={MatrixNumberControl} props={numbers} />
    </main>))
    const apples = page.getByRole('group', { name: 'Apples' })
    await apples.getByRole('textbox', { name: 'January' }).click()
    await userEvent.keyboard(' few')
    await expect.element(apples.getByRole('textbox', { name: 'January' })).toHaveValue(' few')
    await apples.getByRole('textbox', { name: 'February' }).fill('many')
    await apples.getByRole('textbox', { name: 'January' }).fill('')
    expect(answer('texts')).toEqual({ a: { y: 'many' } })
    const february = page.getByRole('group', { name: 'February' })
    await expect.element(february.getByRole('spinbutton', { name: 'Pears' })).toBeRequired()
    await february.getByRole('spinbutton', { name: 'Pears' }).fill('2.5')
    await page.getByRole('group', { name: 'January' }).getByRole('spinbutton', { name: 'Apples' }).fill('0')
    expect(answer('numbers')).toEqual({ a: { x: 0 }, b: { y: 2.5 } })
    for (const width of [320, 768, 1280]) {
      await page.viewport(width, 900)
      expect(host.scrollWidth, String(width)).toBeLessThanOrEqual(width)
    }
  } finally { close() }
})

test('answers two scales and clears a row', async () => {
  const { root, answer, close } = setup()
  const props = matrixDualField.propsSchema.parse({ rows, firstColumns: columns, secondColumns: columns })
  try {
    flushSync(() => root.render(<Sample name="dual" type={matrixDualField} Control={MatrixDualControl} props={props} />))
    const apples = page.getByRole('group', { name: 'Apples' })
    const satisfaction = apples.getByRole('radiogroup', { name: 'Satisfaction' })
    await expect.element(satisfaction).toHaveAttribute('aria-invalid', 'true')
    await apples.getByRole('radiogroup', { name: 'Importance' }).getByRole('radio', { name: 'January' }).click()
    await satisfaction.getByRole('radio', { name: 'February' }).click()
    expect(answer('dual')).toEqual({ a: { first: 'x', second: 'y' } })
    await apples.getByRole('button', { name: 'form.clearMatrixRow Apples' }).click()
    expect(answer('dual')).toBeNull()
  } finally { close() }
})

test('keeps one answer per row when columns head the choice matrix', async () => {
  const { root, answer, close } = setup()
  const single = matrixField.propsSchema.parse({ rows, columns, layout: 'columnsFirst' })
  try {
    const render = (props: typeof single, key: string) => flushSync(() => root.render(
      <Sample key={key} name="choice" type={matrixField} Control={MatrixControl} props={props} />))
    render(single, 'single')
    const january = page.getByRole('group', { name: 'January' })
    const february = page.getByRole('group', { name: 'February' })
    await january.getByRole('radio', { name: 'Apples' }).click()
    await january.getByRole('radio', { name: 'Pears' }).click()
    expect(answer('choice')).toEqual({ a: 'x', b: 'x' })
    await february.getByRole('radio', { name: 'Apples' }).click()
    await expect.element(january.getByRole('radio', { name: 'Apples' })).not.toBeChecked()
    expect(answer('choice')).toEqual({ a: 'y', b: 'x' })
    await february.getByRole('button', { name: 'form.clearMatrixRow Apples' }).click()
    expect(answer('choice')).toEqual({ b: 'x' })

    render({ ...single, multiple: true }, 'multiple')
    await january.getByRole('checkbox', { name: 'Apples' }).click()
    await february.getByRole('checkbox', { name: 'Apples' }).click()
    expect(answer('choice')).toEqual({ a: ['x', 'y'] })
    await january.getByRole('checkbox', { name: 'Apples' }).click()
    expect(answer('choice')).toEqual({ a: ['y'] })
  } finally { close() }
})
