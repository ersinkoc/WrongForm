import { inputRowsSchema, newBuilderNode, parseBuilderField } from '@wrongform/builder-core'
import type { Node, Op } from '@wrongform/builder-core'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page } from 'vitest/browser'
import '@wrongform/ui/tokens.css'
import '@wrongform/ui/styles.css'
import { FieldOptions } from './field-options.js'

const rowsSchema = {
  type: 'array', minItems: 1, maxItems: 3, 'x-wrongform-ui': 'input-rows', 'x-wrongform-scales': true,
  items: { type: 'object', additionalProperties: false, required: ['value', 'label'], properties: {
    value: { type: 'string' }, label: { type: 'object', additionalProperties: { type: 'string' } },
    image: { type: 'string' }, required: { type: 'boolean', default: false },
    visible: { type: 'string', minLength: 1, 'x-wrongform-ui': 'expression' }, min: { type: 'number' },
  } },
}
const propsSchema = {
  safeParse: (props: unknown) => {
    const rows = inputRowsSchema.safeParse((props as { rows?: unknown }).rows)
    return rows.success ? { success: true as const, data: { rows: rows.data.map(row => ({ required: false, ...row })) } } : rows
  },
  toJSONSchema: () => ({ type: 'object', additionalProperties: false, required: ['rows'], properties: { rows: rowsSchema } }),
}
const saved = { rows: [{ value: 'a', label: { en: 'Apples', tr: 'Elma' }, required: false }, { value: 'b', label: { en: 'Pears' }, required: false, image: 'kept' }] }
const entry = parseBuilderField({ id: 'sample/rows', version: 1, label: { en: 'Rows' }, defaultProps: saved, propsSchema: propsSchema.toJSONSchema() })
  ?? expect.unreachable('Expected field metadata')

test('adds, orders, translates and configures input rows without touching their keys', async () => {
  await page.viewport(390, 844)
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  const save = vi.fn<(ops: readonly Op[]) => void>()
  const node = newBuilderNode(entry, 'en')
  const messages: Readonly<Record<string, string>> = { 'builder.inputRow': 'Row {number}', 'builder.inputRowSettings': 'Settings {number}',
    'builder.moveInputRowUp': 'Up {number}', 'builder.moveInputRowDown': 'Down {number}', 'builder.removeInputRow': 'Remove {number}' }
  const t = (key: string, params?: Readonly<Record<string, unknown>>) => (messages[key] ?? key).replace('{number}', String(params?.number))
  const render = (current: Node, locale = 'en') => flushSync(() => root.render(<FieldOptions key={locale} node={current}
    definition={{ kind: 'field', propsSchema }} properties={entry.properties ?? []} locale={locale} fieldData={undefined} references={() => []} t={t}
    planOptions={props => ({ ops: [{ kind: 'node.set', nodeId: current.id, path: ['props'], value: props }] })} save={save} />))
  const apply = page.getByRole('button', { name: 'builder.applyOptions' })
  const result = () => {
    const op = save.mock.lastCall?.[0][0]
    const parsed = op?.kind === 'node.set' ? propsSchema.safeParse(op.value) : undefined
    return parsed?.success ? parsed.data.rows : expect.unreachable('Expected saved rows')
  }
  try {
    render(node)
    await expect.element(page.getByRole('button', { name: 'Up 1' })).toBeDisabled()
    await page.getByRole('button', { name: 'Down 1' }).click()
    await page.getByRole('button', { name: 'builder.addInputRow' }).click()
    const added = page.getByRole('textbox', { name: 'Row 3' })
    await expect.element(added).toHaveFocus()
    await added.fill('Plums')
    await expect.element(page.getByRole('button', { name: 'builder.addInputRow' })).toBeDisabled()
    const second = page.getByRole('group', { name: 'Row 2' })
    await second.getByRole('button', { name: 'Settings 2' }).click()
    await second.getByRole('spinbutton').fill('4')
    await apply.click()
    expect(result()).toEqual([
      { value: 'b', label: { en: 'Pears' }, required: false, image: 'kept' }, { value: 'a', label: { en: 'Apples', tr: 'Elma' }, required: false, min: 4 },
      { value: expect.stringMatching(/^row-/u), label: { en: 'Plums' }, required: false },
    ])
    await page.getByRole('button', { name: 'Remove 1' }).click()
    await expect.element(page.getByRole('textbox', { name: 'Row 1' })).toHaveFocus()

    render(node, 'tr')
    await expect.element(page.getByRole('textbox', { name: 'Row 1' })).toHaveValue('Elma')
    await page.getByRole('textbox', { name: 'Row 2' }).fill('Armut')
    await apply.click()
    expect(result()[1]).toEqual({ value: 'b', label: { en: 'Pears', tr: 'Armut' }, required: false, image: 'kept' })
    await page.getByRole('group', { name: 'builder.answerScales' }).getByRole('button', { name: 'builder.answerScale.yesNo' }).click()
    await expect.element(page.getByRole('textbox', { name: 'Row 3' })).toHaveValue('Kararsızım')
    await apply.click()
    expect(result().map(row => row.value)).toEqual(['yes', 'no', 'uncertain'])
  } finally { root.unmount(); host.remove() }
})
