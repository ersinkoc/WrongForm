import { newBuilderNode, newBuilderPage, parseBuilderField } from '@wrongform/builder-core'
import type { FormSchema, Node, Op } from '@wrongform/builder-core'
import type { ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page } from 'vitest/browser'
import '@wrongform/ui/tokens.css'
import '@wrongform/ui/styles.css'
import { FieldOptions } from './field-options.js'
import { PageSettings } from './page-settings.js'

const t = (key: string, params?: Readonly<Record<string, unknown>>) => params?.number ? `${key} ${String(params.number)}` : key
const text = { type: 'object', additionalProperties: { type: 'string' } }
const propsSchema = {
  safeParse: (props: unknown) => ({ success: true as const, data: props as Record<string, unknown> }),
  toJSONSchema: () => ({ type: 'object', required: ['options'], properties: {
    options: { type: 'array', minItems: 1, items: { type: 'object', required: ['value', 'label'],
      properties: { value: { type: 'string' }, label: text, pinned: { type: 'boolean' } } } },
    shuffle: { type: 'boolean', title: 'builder.property.shuffleOptions' },
  } }),
}
const options = ['a', 'b'].map(value => ({ value, label: { en: value } }))
const entry = parseBuilderField({ id: 'sample/choice', version: 1, label: { en: 'Choice' }, defaultProps: { options }, propsSchema: propsSchema.toJSONSchema() })
  ?? expect.unreachable('Expected field metadata')

function mount() {
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  return { render: (view: ReactNode) => flushSync(() => root.render(view)), close: () => { root.unmount(); host.remove() } }
}

test('pins an option only while the options are shuffled', async () => {
  const { render, close } = mount()
  const save = vi.fn<(ops: readonly Op[]) => void>()
  const show = (node: Node) => render(<FieldOptions node={node} definition={{ kind: 'field', propsSchema }} properties={entry.properties ?? []}
    locale="en" fieldData={undefined} references={() => []} t={t}
    planOptions={props => ({ ops: [{ kind: 'node.set', nodeId: node.id, path: ['props'], value: props }] })} save={save} />)
  const saved = () => {
    const op = save.mock.lastCall?.[0][0]
    return op?.kind === 'node.set' ? op.value : expect.unreachable('Expected saved options')
  }
  const node = newBuilderNode(entry, 'en')
  try {
    show(node)
    const pin = page.getByRole('checkbox', { name: 'builder.pinChoice 2' })
    await expect.element(pin).not.toBeInTheDocument()
    await page.getByRole('combobox').click()
    await page.getByRole('option', { name: 'builder.optionYes' }).click()
    await pin.click()
    await page.getByRole('button', { name: 'builder.applyOptions' }).click()
    expect(saved()).toEqual({ options: [options[0], { ...options[1], pinned: true }], shuffle: true })
    show({ ...node, props: { options: [options[0], { ...options[1], pinned: true }], shuffle: true } } as Node)
    await expect.element(pin).toBeChecked()
    await pin.click()
    await page.getByRole('button', { name: 'builder.applyOptions' }).click()
    expect(saved()).toEqual({ options, shuffle: true })
  } finally { close() }
})

test('sets the order of a page and offers page order only with several pages', async () => {
  const { render, close } = mount()
  const save = vi.fn<(ops: readonly Op[]) => void>()
  const [first, second] = [newBuilderPage(), newBuilderPage()]
  const show = (pages: FormSchema['pages'], shufflePages: boolean) => render(<PageSettings page={first} pages={pages} shufflePages={shufflePages} wizard={false} locale="en" t={t}
    references={() => []} fields={() => []} emptyChecks={[]} save={save} saveFlow={() => null} />)
  const control = (name: string) => page.getByRole('switch', { name: `builder.pageOrder.${name}` })
  try {
    show([first], false)
    await page.getByRole('button', { name: 'builder.pageSettings' }).click()
    await expect.element(control('shuffle')).not.toBeChecked()
    await expect.element(control('shufflePages')).not.toBeInTheDocument()
    show([first, second], false)
    await control('shuffle').click()
    await control('pinned').click()
    await control('shufflePages').click()
    await page.getByRole('button', { name: 'builder.applyPageChanges' }).click()
    expect(save.mock.lastCall?.[0]).toEqual([
      { kind: 'page.set', pageId: first.id, path: ['shuffle'], value: true }, { kind: 'page.set', pageId: first.id, path: ['pinned'], value: true },
      { kind: 'form.set', path: ['settings', 'shufflePages'], value: true },
    ])
  } finally { close() }
})

test('sets and removes the time limit of a page only when pages are shown one by one', async () => {
  const { render, close } = mount()
  const save = vi.fn<(ops: readonly Op[]) => void>()
  const first = newBuilderPage()
  const show = (seconds: number | undefined, wizard: boolean) => {
    const shown = { ...first, ...(seconds !== undefined && { timeLimitSeconds: seconds }) }
    render(<PageSettings key={String(seconds)} page={shown} pages={[shown]} shufflePages={false} wizard={wizard} locale="en" t={t}
      references={() => []} fields={() => []} emptyChecks={[]} save={save} saveFlow={() => null} />)
  }
  const limit = page.getByRole('spinbutton', { name: 'builder.time.page' })
  const apply = page.getByRole('button', { name: 'builder.applyPageChanges' })
  try {
    show(undefined, false)
    await page.getByRole('button', { name: 'builder.pageSettings' }).click()
    await expect.element(apply).toBeVisible()
    await expect.element(limit).not.toBeInTheDocument()
    show(undefined, true)
    await limit.fill('45')
    await apply.click()
    expect(save.mock.lastCall?.[0]).toEqual([{ kind: 'page.set', pageId: first.id, path: ['timeLimitSeconds'], value: 45 }])
    show(45, false)
    await page.getByRole('button', { name: 'builder.pageSettings' }).click()
    await limit.fill('')
    await apply.click()
    expect(save.mock.lastCall?.[0]).toEqual([{ kind: 'page.unset', pageId: first.id, path: ['timeLimitSeconds'] }])
  } finally { close() }
})
