import { analyzeForm, createFormEngine } from '@wrongform/engine'
import type { EngineRegistry } from '@wrongform/engine'
import type { FieldRendererProps } from '@wrongform/plugin-sdk/client'
import { emptySchema, fieldNodeSchema, valueSchema } from '@wrongform/schema'
import type { FormSchema, Node } from '@wrongform/schema'
import { Input } from '@wrongform/ui'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test } from 'vitest'
import { page } from 'vitest/browser'
import '@wrongform/ui/tokens.css'
import '@wrongform/ui/styles.css'
import { createClientFieldRegistry, FormView } from './index.js'
import type { FormViewProps } from './index.js'

function fixture() {
  const nodes: Node[] = [
    { id: 'nd_01', kind: 'field', type: 'sample/input', typeVersion: 1, key: 'name', label: { en: 'Name' },
      props: {}, layout: { span: 6 } },
    { id: 'nd_02', kind: 'field', type: 'sample/input', typeVersion: 1, key: 'note', label: { en: 'Private note' },
      description: { en: 'A note for the team.' }, logic: { visible: "name == 'Deniz'", required: true }, props: {}, layout: { span: 6 } },
    { id: 'nd_03', kind: 'repeat', type: 'sample/repeat', typeVersion: 1, key: 'members', label: { en: 'Members' },
      children: ['nd_04'], props: { min: 2, max: 3, display: 'cards' }, layout: { span: 12 } },
    { id: 'nd_04', kind: 'field', type: 'sample/input', typeVersion: 1, key: 'member', label: { en: 'Member name' },
      props: {}, layout: { span: 12 } },
    { id: 'nd_05', kind: 'field', type: 'sample/unavailable', typeVersion: 1, key: 'legacy', label: { en: 'Legacy field' },
      props: {}, layout: { span: 12 } },
    { id: 'nd_06', kind: 'section', type: 'sample/section', typeVersion: 1, label: { en: 'Profile' },
      children: ['nd_01', 'nd_02'], props: {}, layout: { span: 12 } },
  ]
  const initial = emptySchema('en')
  const schema: FormSchema = { ...initial, pages: [{ id: 'pg_01', title: { en: 'Example form' }, children: ['nd_06', 'nd_03', 'nd_05'] }],
    nodes: Object.fromEntries(nodes.map(node => [node.id, node])) }
  const engineRegistry: EngineRegistry = {
    fields: new Map([['sample/input', { exprType: 'string' }], ['sample/repeat', { exprType: 'record' }],
      ['sample/section', { exprType: 'record' }], ['sample/unavailable', { exprType: 'string' }]]),
    functions: new Map(),
  }
  const analysis = analyzeForm(schema, engineRegistry)
  if (!analysis.success) throw new Error(JSON.stringify(analysis.error))
  const engine = createFormEngine({ schema, registry: engineRegistry, analysis: analysis.data, context: {
    now: '2026-12-01T10:00:00Z', timezone: 'Europe/Istanbul', locale: 'en',
  } })
  const registry = createClientFieldRegistry()
  const fields = registry.fields('sample')
  fields.register({
    name: 'input', kind: 'field', version: 1, category: 'basic', icon: 'text', label: { en: 'Input' },
    propsSchema: fieldNodeSchema.shape.props, defaultProps: {}, valueSchema: () => valueSchema, exprType: 'string',
    ai: { description: 'Text input' },
  })
  fields.registerRenderer('input', ({ control, state, mode, ids, value, onBlur, onChange }: FieldRendererProps<unknown, unknown>) => (
    <Input {...control} id={ids.input} aria-labelledby={ids.label} value={typeof value === 'string' ? value : ''}
      disabled={!state.enabled} readOnly={mode !== 'fill' || state.readonly}
      onBlur={onBlur} onChange={event => onChange(event.currentTarget.value)} />
  ))
  return { schema, engine, registry }
}

function mount(renderer: ReturnType<typeof fixture>) {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  return {
    render: (mode: FormViewProps['mode']) => flushSync(() => root.render(<main>
      <FormView {...renderer} mode={mode} locale="en"
        uploads={{ async upload() { throw new Error('No file field') } }} dataSource={async () => []}
        t={(key, params) => key === 'form.repeatItem' ? `Member ${params?.number}` : key} />
    </main>)),
    dispose() { root.unmount(); host.remove() },
  }
}

test('projects plugin controls, validates values and scopes edits to a repeat row', async () => {
  const renderer = fixture()
  const view = mount(renderer)
  try {
    view.render('fill')
    const name = page.getByRole('textbox', { name: 'Name', exact: true })
    const note = page.getByRole('textbox', { name: 'Private note' })
    await expect.element(note).not.toBeInTheDocument()
    await name.fill('Deniz')
    await expect.element(note).toBeRequired()
    await expect.element(note).toHaveAccessibleDescription('A note for the team.')
    await note.click()
    await name.click()
    await expect.element(note).toBeInvalid()
    await page.getByRole('group', { name: 'Member 2', exact: true }).getByRole('textbox', { name: 'Member name' }).fill('Arda')
    expect(renderer.engine.getState().values).toMatchObject({ name: 'Deniz', members: [{}, { member: 'Arda' }] })
    await expect.element(page.getByText('form.unsupportedField')).toBeVisible()
    view.render('readonly')
    await expect.element(name).toHaveAttribute('readonly')
    await expect.element(note).toBeVisible()
  } finally { view.dispose() }
})

test('includes inactive design fields without making their controls interactive', async () => {
  const renderer = fixture()
  const view = mount(renderer)
  try {
    const before = renderer.engine.getState().values
    view.render('design')
    await expect.element(page.getByText('Private note')).toBeVisible()
    const input = page.getByRole('textbox', { name: 'Name', exact: true }).element()
    expect(input.closest('[inert]')).not.toBeNull()
    if (!(input instanceof HTMLInputElement)) throw new Error('Expected the plugin input')
    input.focus()
    expect(document.activeElement).not.toBe(input)
    expect(renderer.engine.getState().values).toEqual(before)
  } finally { view.dispose() }
})
