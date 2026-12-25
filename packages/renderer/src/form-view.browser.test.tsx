import axe from 'axe-core'
import { analyzeForm, createFormEngine, standardFunctions } from '@wrongform/engine'
import type { EngineRegistry } from '@wrongform/engine'
import { phoneMetadata } from '@wrongform/plugin-sdk/client'
import type { FieldRendererProps } from '@wrongform/plugin-sdk/client'
import { emptySchema, fieldNodeSchema, valueSchema } from '@wrongform/schema'
import type { FormSchema, Node, PageId } from '@wrongform/schema'
import { IconButton, Input } from '@wrongform/ui'
import { Profiler } from 'react'
import type { ProfilerOnRenderCallback } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import '@wrongform/ui/tokens.css'
import '@wrongform/ui/styles.css'
import { createClientFieldRegistry, createRuntimeRegistry, FormView } from './index.js'
import type { FormDesignOptions, FormViewProps } from './index.js'
import { exampleSchema } from './fixtures/example.js'

function fixture(display: 'cards' | 'table' = 'cards', collapsible = false, min = 2, memberDescription?: string) {
  const nodes: Node[] = [
    { id: 'nd_01', kind: 'field', type: 'sample/input', typeVersion: 1, key: 'name', label: { en: 'Name' },
      placeholder: { en: 'Your name' }, props: {}, layout: { span: 6 } },
    { id: 'nd_02', kind: 'field', type: 'sample/input', typeVersion: 1, key: 'note', label: { en: 'Private note' },
      description: { en: 'A note for the team.' }, logic: { visible: "name == 'Deniz'", required: true }, props: {}, layout: { span: 6 } },
    { id: 'nd_03', kind: 'repeat', type: 'sample/repeat', typeVersion: 1, key: 'members', label: { en: 'Members' },
      children: ['nd_04'], props: { min, max: Math.max(3, min), display }, layout: { span: 12 } },
    { id: 'nd_04', kind: 'field', type: 'sample/input', typeVersion: 1, key: 'member', label: { en: 'Member name' },
      ...(memberDescription && { description: { en: memberDescription } }),
      props: {}, layout: { span: 12 } },
    { id: 'nd_05', kind: 'field', type: 'sample/unavailable', typeVersion: 1, key: 'legacy', label: { en: 'Legacy field' },
      props: {}, layout: { span: 12 } },
    { id: 'nd_06', kind: 'section', type: 'sample/section', typeVersion: 1, label: { en: 'Profile' },
      children: ['nd_01', 'nd_02'], props: collapsible ? { collapsible: true, border: false } : {}, layout: { span: 12 } },
  ]
  const initial = emptySchema('en')
  const schema: FormSchema = { ...initial, pages: [{ id: 'pg_01', title: { en: 'Example form' }, children: ['nd_06', 'nd_03', 'nd_05'] }],
    nodes: Object.fromEntries(nodes.map(node => [node.id, node])) }
  const engineRegistry: EngineRegistry = {
    fields: new Map([['sample/input', { exprType: 'string', valueSchema: () => valueSchema }], ['sample/repeat', { exprType: 'record' }],
      ['sample/section', { exprType: 'record' }], ['sample/unavailable', { exprType: 'string' }]]),
    functions: new Map(),
  }
  const analysis = analyzeForm(schema, engineRegistry)
  if (!analysis.success) throw new Error(JSON.stringify(analysis.error))
  const engine = createFormEngine({ schema, registry: engineRegistry, analysis: analysis.data, context: {
    now: '2026-12-01T10:00:00Z', timezone: 'Europe/Istanbul', locale: 'en',
  } })
  return { schema, engine, registry: testFields('sample', ['input']) }
}

function testFields(pluginId: string, names: readonly string[]) {
  const registry = createClientFieldRegistry()
  const fields = registry.fields(pluginId)
  for (const name of names) {
    fields.register({
      name, kind: 'field', version: 1, category: 'basic', icon: 'text', label: { en: 'Input' },
      propsSchema: fieldNodeSchema.shape.props, defaultProps: {}, valueSchema: () => valueSchema, exprType: 'string',
      ai: { description: 'Text input' },
    })
    fields.registerRenderer(name, ({ control, state, mode, ids, value, placeholder, onBlur, onChange }: FieldRendererProps<unknown, unknown>) => (
      <Input {...control} id={ids.input} aria-labelledby={ids.label} value={typeof value === 'string' ? value : ''}
        disabled={!state.enabled} readOnly={mode !== 'fill' || state.readonly} placeholder={placeholder}
        onBlur={onBlur} onChange={event => onChange(event.currentTarget.value)} />
    ))
  }
  return registry
}

function mount(renderer: ReturnType<typeof fixture>, design?: FormDesignOptions, onRender?: ProfilerOnRenderCallback) {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  return {
    render: (mode: FormViewProps['mode'], pageId?: PageId) => {
      const form = <FormView {...renderer} mode={mode} locale={renderer.schema.settings.defaultLocale} {...(design && { design })} {...(pageId && { pageId })}
        uploads={{ async upload() { throw new Error('No file field') } }} dataSource={async () => []}
        t={(key, params) => {
          if (key === 'form.repeatItem') return `Member ${params?.number}`
          if (key === 'form.designSelect') return `Select ${params?.label}`
          return key
        }} />
      flushSync(() => root.render(<main>{onRender ? <Profiler id="Form" onRender={onRender}>{form}</Profiler> : form}</main>))
    },
    dispose() { root.unmount(); host.remove() },
  }
}

test('supplies registered locale data to a field renderer after all runtime entries load', async () => {
  const runtime = await createRuntimeRegistry([{
    pluginId: 'sample',
    setup(ctx) {
      ctx.fields.register({
        name: 'input', kind: 'field', version: 1, category: 'basic', icon: 'text', label: { en: 'Input' },
        propsSchema: fieldNodeSchema.shape.props, defaultProps: {}, valueSchema: () => valueSchema, exprType: 'string',
        ai: { description: 'Regional input' },
      })
      ctx.fields.registerRenderer('input', ({ control, ids, fieldData }) =>
        <Input {...control} id={ids.input} aria-labelledby={ids.label} value={phoneMetadata(fieldData).TR?.callingCode ?? ''} readOnly />)
    },
  }, {
    pluginId: 'locale-en',
    setup(ctx) {
      ctx.locales.registerPhoneMeta({ country: 'TR', callingCode: '+90', nationalPattern: '[2-9][0-9]{9}', example: '5XX XXX XX XX' })
    },
  }])
  const view = mount({ ...fixture(), registry: runtime.fieldRegistry })
  try {
    expect(phoneMetadata(runtime.engineRegistry.fieldData).TR?.pluginId).toBe('locale-en')
    view.render('fill')
    await expect.element(page.getByRole('textbox', { name: 'Name', exact: true })).toHaveValue('+90')
  } finally { view.dispose() }
})

test('preserves design-only answers while leaving their repeat table column out of the form', async () => {
  const renderer = fixture('table')
  renderer.registry.fields('sample').register({
    name: 'input', kind: 'field', version: 1, category: 'basic', icon: 'text', label: { en: 'Input' },
    propsSchema: fieldNodeSchema.shape.props, defaultProps: {}, valueSchema: () => valueSchema, exprType: 'string',
    designOnly: () => true, ai: { description: 'Design-only answer' },
  })
  const view = mount(renderer)
  try {
    view.render('design')
    await expect.element(page.getByText('Member name', { exact: true })).toBeVisible()
    view.render('fill')
    const table = page.getByRole('table', { name: 'Members', exact: true })
    await expect.element(table).toBeVisible()
    await expect.element(table.getByRole('columnheader', { name: 'Member name', exact: true })).not.toBeInTheDocument()
    renderer.engine.setValue(['members', 0, 'member'], 'Stored')
    expect(renderer.engine.getState().values.members).toMatchObject([{ member: 'Stored' }, {}])
    view.render('readonly')
    await expect.element(table.getByRole('columnheader', { name: 'Member name', exact: true })).not.toBeInTheDocument()
  } finally { view.dispose() }
  const reviewer = { ...renderer, revealHidden: true }
  const review = mount(reviewer)
  try {
    review.render('readonly')
    await expect.element(page.getByRole('columnheader', { name: 'Member name', exact: true })).toBeVisible()
  } finally { review.dispose() }
})

test('projects plugin controls, validates values and scopes edits to a repeat row', async () => {
  const renderer = fixture()
  const view = mount(renderer)
  try {
    view.render('fill')
    const name = page.getByRole('textbox', { name: 'Name', exact: true })
    const note = page.getByRole('textbox', { name: 'Private note' })
    await expect.element(name).toHaveAttribute('placeholder', 'Your name')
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

test('keeps section answers in their own scope and opens a collapsed section when a child is invalid', async () => {
  const renderer = fixture('cards', true)
  const view = mount(renderer)
  try {
    view.render('fill')
    const section = page.getByRole('button', { name: 'Profile', exact: true })
    const name = page.getByRole('textbox', { name: 'Name', exact: true })
    const note = page.getByRole('textbox', { name: 'Private note', exact: true })
    await expect.element(section).toHaveAttribute('aria-expanded', 'true')
    await name.fill('Deniz')
    await userEvent.keyboard('{Shift>}{Tab}{/Shift}')
    await expect.element(section).toHaveFocus()
    await userEvent.keyboard('{Enter}')
    await expect.element(section).toHaveAttribute('aria-expanded', 'false')
    await expect.element(note).not.toBeInTheDocument()
    flushSync(() => { renderer.engine.validate('all') })
    await expect.element(section).toHaveAttribute('aria-expanded', 'true')
    await expect.element(note).toHaveAttribute('aria-invalid', 'true')
    await expect.element(section).toHaveAttribute('aria-disabled', 'true')
    await note.fill('Ready')
    flushSync(() => { renderer.engine.validate('all') })
    await expect.element(section).toHaveAttribute('aria-expanded', 'true')
    expect(renderer.engine.getState().values.name).toBe('Deniz')
    expect(renderer.engine.getState().values).not.toHaveProperty('section')
  } finally { view.dispose() }
})

test('marks added, changed and removed design fields with their accessible labels', async () => {
  const view = mount(fixture(), { ghostChanges: new Map([
    ['nd_01', 'added'], ['nd_02', 'changed'], ['nd_06', 'removed'],
  ]) })
  try {
    view.render('design')
    for (const kind of ['added', 'changed', 'removed']) {
      const badge = page.getByText('form.designGhost.' + kind, { exact: true })
      await expect.element(badge).toBeVisible()
      const frame = badge.element().closest('[data-node-id]')
      expect(frame?.getAttribute('data-ghost')).toBe(kind)
      if (frame) expect(getComputedStyle(frame).borderTopStyle).toBe('dashed')
    }
    view.render('readonly')
    await expect.element(page.getByText('form.designGhost.added')).not.toBeInTheDocument()
  } finally { view.dispose() }
})

test('gives a compact design field the full card width below its tools', async () => {
  const renderer = fixture()
  const original = renderer.schema.nodes.nd_01 ?? expect.unreachable('Expected the sample field')
  const title = 'Legal name of the person submitting this request'
  const schema = { ...renderer.schema, nodes: { ...renderer.schema.nodes, nd_01: { ...original, label: { en: title } } } }
  const view = mount({ ...renderer, schema }, {
    onSelect() {},
    renderFrame: (_node, frame) => frame(<IconButton label="Move field">↕</IconButton>),
  })
  try {
    view.render('design')
    const form = page.getByRole('main').element()
    if (!(form instanceof HTMLElement)) throw new Error('Expected the form container')
    form.style.inlineSize = '296px'
    form.style.setProperty('--wf-control-size', '3rem')
    const select = page.getByRole('button', { name: `Select ${title}`, exact: true }).element()
    const card = select.closest('[data-node-id]')
    const move = card?.querySelector('[aria-label="Move field"]')
    const label = card?.querySelector('label')
    const control = card?.querySelector('input')
    if (!card || !move || !label || !control) throw new Error('Expected the design card, tools and field')
    const cardBounds = card.getBoundingClientRect()
    const controlBounds = control.getBoundingClientRect()
    const moveBounds = move.getBoundingClientRect()
    const selectBounds = select.getBoundingClientRect()
    expect(label.getBoundingClientRect().height).toBeGreaterThan(moveBounds.height)
    expect(label.getBoundingClientRect().right).toBeLessThanOrEqual(moveBounds.left)
    expect(controlBounds.top).toBeGreaterThanOrEqual(Math.max(moveBounds.bottom, selectBounds.bottom))
    expect(cardBounds.right - controlBounds.right).toBeCloseTo(controlBounds.left - cardBounds.left, 0)
  } finally { view.dispose() }
})

test('includes inactive design fields without making their controls interactive', async () => {
  const renderer = fixture()
  const onSelect = vi.fn()
  const view = mount(renderer, {
    selected: new Set(['nd_02']), ghosts: new Set(['nd_02']), comments: new Map([['nd_02', 2]]),
    presence: new Map([['nd_02', ['Ayla']]]), onSelect,
    renderHandles: node => node.id === 'nd_02' && <button type="button">Resize field</button>,
  })
  try {
    const before = renderer.engine.getState().values
    view.render('design')
    await expect.element(page.getByText('Private note')).toBeVisible()
    const input = page.getByRole('textbox', { name: 'Name', exact: true }).element()
    expect(input.closest('[inert]')).not.toBeNull()
    if (!(input instanceof HTMLInputElement)) throw new Error('Expected the plugin input')
    input.focus()
    expect(document.activeElement).not.toBe(input)
    const select = page.getByRole('button', { name: 'Select Private note' })
    await expect.element(select).toHaveAttribute('aria-pressed', 'true')
    await select.click()
    expect(onSelect).toHaveBeenCalledWith('nd_02', 'replace')
    await expect.element(page.getByRole('button', { name: 'Resize field' })).toBeVisible()
    await expect.element(page.getByText('form.designHidden')).toBeVisible()
    await expect.element(page.getByText('form.designComments')).toBeVisible()
    await expect.element(page.getByText('Ayla')).toBeVisible()
    expect(renderer.engine.getState().values).toEqual(before)
  } finally { view.dispose() }
})

test.each(['cards', 'table'] as const)('adds and removes repeat rows in %s within the engine limits', async display => {
  const renderer = fixture(display)
  const view = mount(renderer)
  try {
    view.render('fill')
    const add = page.getByRole('button', { name: 'form.repeatAdd' })
    const remove = page.getByRole('button', { name: 'form.repeatRemove' })
    const table = page.getByRole('table', { name: 'Members' })
    if (display === 'table') await expect.element(table).toBeVisible()
    else await expect.element(table).not.toBeInTheDocument()
    await expect.element(remove).not.toBeInTheDocument()
    await add.click()
    await expect.element(add).not.toBeInTheDocument()
    await (display === 'table'
      ? page.getByRole('row', { name: /Member 3/u })
      : page.getByRole('group', { name: 'Member 3', exact: true })
    ).getByRole('button', { name: 'form.repeatRemove' }).click()
    expect(renderer.engine.getState().values.members).toHaveLength(2)
    await expect.element(remove).not.toBeInTheDocument()
    view.render('readonly')
    await expect.element(add).not.toBeInTheDocument()
  } finally { view.dispose() }
})

test.each(['cards', 'table'] as const)('reorders %s rows without remounting an answer control', async display => {
  const renderer = fixture(display)
  const view = mount(renderer)
  try {
    view.render('fill')
    const row = (index: number) => display === 'table'
      ? page.getByRole('row', { name: new RegExp(`^Member ${index}(?:\\s|$)`, 'u') })
      : page.getByRole('group', { name: `Member ${index}`, exact: true })
    const answer = (index: number) => row(index).getByRole('textbox', { name: 'Member name', exact: true })
    const up = (index: number) => row(index).getByRole('button', { name: 'form.repeatMoveUp', exact: true })
    const down = (index: number) => row(index).getByRole('button', { name: 'form.repeatMoveDown', exact: true })
    await answer(1).fill('Ada')
    const ada = answer(1).element()
    await answer(2).fill('Bea')
    await expect.element(up(1)).toBeDisabled()
    await expect.element(down(2)).toBeDisabled()
    const moveDown = down(1).element()
    if (!(moveDown instanceof HTMLButtonElement)) expect.unreachable('Expected the row move button')
    moveDown.focus()
    flushSync(() => moveDown.click())
    expect(document.activeElement).toBe(up(2).element())
    await expect.element(answer(1)).toHaveValue('Bea')
    await expect.element(answer(2)).toHaveValue('Ada')
    expect(answer(2).element()).toBe(ada)
    await expect.element(up(2)).toHaveFocus()
    await userEvent.keyboard('{Enter}')
    await expect.element(answer(1)).toHaveValue('Ada')
    await expect.element(down(1)).toHaveFocus()
    expect(renderer.engine.getState().values.members).toEqual([{ member: 'Ada' }, { member: 'Bea' }])
    view.render('readonly')
    await expect.element(up(1)).not.toBeInTheDocument()
  } finally { view.dispose() }
})

test.each(['cards', 'table'] as const)('scrolls and edits a 50-row repeat in %s within the React render budget', { tags: ['renderer-timing'] }, async display => {
  const renderer = fixture(display, false, 50)
  const measurements: number[] = []
  const view = mount(renderer, undefined, (_id, phase, duration) => {
    if (phase === 'update') measurements.push(duration)
  })
  try {
    view.render('fill')
    const last = display === 'table'
      ? page.getByRole('row', { name: /^Member 50(?:\s|$)/u })
      : page.getByRole('group', { name: 'Member 50', exact: true })
    await expect.element(last).toBeVisible()
    const beforeScroll = measurements.length
    last.element().scrollIntoView({ block: 'center' })
    await expect.poll(() => last.element().getBoundingClientRect().top).toBeLessThan(window.innerHeight)
    expect(measurements.length).toBe(beforeScroll)
    const renderBudget = (baseline: number) => {
      const samples = measurements.slice(baseline + 3).sort((a, b) => a - b)
      expect(samples).toHaveLength(9)
      expect(samples[4]).toBeLessThan(16)
    }
    for (let index = 0; index < 12; index++) {
      flushSync(() => { renderer.engine.setValue(['members', 49, 'member'], `Answer ${index}`) })
    }
    renderBudget(beforeScroll)
    const beforeMoves = measurements.length
    for (let index = 0; index < 12; index++) {
      const [from, to] = index % 2 === 0 ? [49, 48] as const : [48, 49] as const
      flushSync(() => { renderer.engine.moveRepeatItem(['members'], from, to) })
    }
    renderBudget(beforeMoves)
    await expect.element(last.getByRole('textbox', { name: 'Member name', exact: true })).toHaveValue('Answer 11')
  } finally { view.dispose() }
})

test('refreshes repeat field descriptions when an expression uses a value outside the row', async () => {
  const renderer = fixture('cards', false, 2, 'For {{ name }}')
  const view = mount(renderer)
  try {
    view.render('fill')
    const name = page.getByRole('textbox', { name: 'Name', exact: true })
    const member = page.getByRole('group', { name: 'Member 1', exact: true })
      .getByRole('textbox', { name: 'Member name', exact: true })
    await name.fill('Nur')
    await expect.element(member).toHaveAccessibleDescription('For Nur')
    await name.fill('Sam')
    await expect.element(member).toHaveAccessibleDescription('For Sam')
  } finally { view.dispose() }
})

test('renders the normative form in all three modes with a count-driven repeat', async () => {
  const registry: EngineRegistry = {
    fields: new Map([['core-fields/radio', { exprType: 'string' }], ['core-fields/text', { exprType: 'string' }],
      ['core-fields/number', { exprType: 'number' }], ['core-fields/repeat', { exprType: 'record' }],
      ['core-fields/date', { exprType: 'date', expressions: { max: 'date' } }], ['core-fields/checkbox', { exprType: 'boolean' }]]),
    functions: new Map(standardFunctions.map(definition => [definition.name, definition])),
  }
  const analysis = analyzeForm(exampleSchema, registry)
  if (!analysis.success) throw new Error(JSON.stringify(analysis.error))
  const engine = createFormEngine({ schema: exampleSchema, registry, analysis: analysis.data, context: {
    now: '2026-12-01T10:00:00Z', timezone: 'Europe/Istanbul', locale: 'tr',
  } })
  const view = mount({ schema: exampleSchema, engine, registry: testFields('core-fields', ['radio', 'text', 'number', 'date', 'checkbox']) })
  try {
    view.render('fill')
    await expect.element(page.getByRole('heading', { name: 'Kişisel bilgiler' })).toBeVisible()
    await expect.element(page.getByRole('heading', { name: 'Onay' })).not.toBeInTheDocument()
    await expect.element(page.getByRole('textbox', { name: 'Eşinizin adı' })).not.toBeInTheDocument()
    await page.getByRole('textbox', { name: 'Medeni durum' }).fill('married')
    await expect.element(page.getByRole('textbox', { name: 'Eşinizin adı' })).toBeVisible()
    flushSync(() => { engine.setValue(['child_count'], 2) })
    view.render('fill', 'pg_02')
    await expect.element(page.getByRole('group', { name: 'Çocuk 2', exact: true })).toBeVisible()
    await expect.element(page.getByRole('button', { name: 'form.repeatAdd' })).not.toBeInTheDocument()
    view.render('readonly')
    await expect.element(page.getByRole('heading', { name: 'Onay' })).toBeVisible()
    await expect.element(page.getByRole('textbox', { name: 'Medeni durum' })).toHaveAttribute('readonly')
    const audit = await axe.run(page.getByRole('main').element(), {
      runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
    })
    expect(audit.violations).toEqual([])
    flushSync(() => { engine.setValue(['marital_status'], 'single') })
    view.render('design')
    await expect.element(page.getByText('Eşinizin adı')).toBeVisible()
    await expect.element(page.getByRole('group', { name: 'Çocuk 2', exact: true })).not.toBeInTheDocument()
  } finally { view.dispose() }
})
