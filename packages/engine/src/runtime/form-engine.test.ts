import { v } from '@oxog/vld'
import { emptySchema } from '@wrongform/schema'
import type { FormSchema, Node } from '@wrongform/schema'
import { expect, test, vi } from 'vitest'
import { analyzeForm } from '../analysis/analyze-form.js'
import type { EngineFieldDefinition } from '../analysis/analyze-form.js'
import { exampleSchema } from '../fixtures/example.js'
import { standardFunctions } from '../stdlib/index.js'
import { createFormEngine } from './form-engine.js'
import type { FormEngineInput } from './form-engine.js'

declare const performance: { now(): number }

const registry: FormEngineInput['registry'] = {
  fields: new Map<string, EngineFieldDefinition>([
    ['core-fields/radio', { exprType: 'string' }],
    ['core-fields/text', { exprType: 'string' }],
    ['core-fields/number', { exprType: 'number' }],
    ['core-fields/repeat', { exprType: 'record' }],
    ['core-fields/date', { exprType: 'date', expressions: { max: 'date' } }],
    ['core-fields/checkbox', { exprType: 'boolean' }],
    ['test/section', { exprType: 'record' }],
    ['test/normalized', {
      exprType: 'string', propsSchema: v.object({ prefix: v.string().default('WF-') }),
      normalize: (raw, props) => typeof raw === 'string' ? `${String(props.prefix)}${raw.trim()}` : null,
    }],
  ]),
  functions: new Map(standardFunctions.map(definition => [definition.name, definition])),
}

function prepare(schema: FormSchema, overrides: Partial<FormEngineInput> = {}): FormEngineInput {
  const selected = overrides.registry ?? registry
  const analysis = analyzeForm(schema, selected)
  if (!analysis.success) throw new Error(JSON.stringify(analysis.error))
  return { schema, registry: selected, analysis: analysis.data,
    context: { now: '2026-11-29T22:30:00Z', timezone: 'Europe/Istanbul', locale: 'tr' }, ...overrides }
}

function field(id: Node['id'], key: string, logic?: Node['logic']): Node {
  return {
    id, key, kind: 'field', type: 'core-fields/number', typeVersion: 1, layout: { span: 12 }, props: {},
    ...(logic && { logic }),
  }
}

function single(nodes: Node[], children = nodes.map(node => node.id)): FormSchema {
  const base = emptySchema('en')
  return { ...base, nodes: Object.fromEntries(nodes.map(node => [node.id, node])), pages: [{ id: 'pg_01', children }] }
}

test('the normative example preserves hidden values and count-driven repeat rows', () => {
  const engine = createFormEngine(prepare(exampleSchema))
  expect(engine.getState().values.child_count).toBe(0)
  expect(engine.getState().nodes.get('nd_02')?.visible).toBe(false)
  engine.setValue(['marital_status'], 'married')
  engine.setValue(['spouse_name'], 'Deniz')
  engine.setValue(['marital_status'], 'single')
  expect(engine.getState().nodes.get('nd_02')).toMatchObject({ visible: false, value: null })
  expect(engine.getState().values.spouse_name).toBe('Deniz')
  engine.setValue(['marital_status'], 'married')
  expect(engine.getState().nodes.get('nd_02')).toMatchObject({ visible: true, value: 'Deniz' })
  engine.setValue(['child_count'], 3)
  engine.setValue(['children', 1, 'name'], 'B')
  engine.setValue(['children', 1, 'birth_date'], '2017-02-03')
  engine.setValue(['children', 2, 'name'], 'C')
  expect(engine.getState().vars.minor_children).toBe(1)
  const shrink = engine.setValue(['child_count'], 1)
  expect(shrink.nodes).toContain('nd_05@children.1')
  expect(engine.getState().nodes.has('nd_05@children.1')).toBe(false)
  expect(engine.getState().values.children).toMatchObject([{}, { name: 'B' }, { name: 'C' }])
  engine.setValue(['child_count'], 2)
  expect(engine.getState().nodes.get('nd_05@children.1')?.value).toBe('B')
  expect(engine.getState().nodes.get('nd_06@children.1')?.value).toBe('2017-02-03')
  expect(engine.getState().vars.minor_children).toBe(1)
  expect(engine.addRepeatItem(['children']).cells).toEqual([])
})

test('early cutoff preserves independent computed branches and reports stored paths', () => {
  const evaluate = vi.fn((args: readonly unknown[]) => typeof args[0] === 'number' ? args[0] : null)
  const functions = new Map(registry.functions).set('observe', {
    name: 'observe', signature: { params: [{ type: 'number' }], returns: 'number' }, impl: evaluate,
  })
  const schema = single([
    field('nd_01', 'score', { default: '1' }),
    field('nd_02', 'rounded', { value: 'floor(score)' }),
    field('nd_03', 'measured', { value: 'observe(rounded)' }),
    field('nd_04', 'independent', { value: 'observe(11)' }),
  ])
  const engine = createFormEngine(prepare(schema, { registry: { ...registry, functions } }))
  const listener = vi.fn()
  const stop = engine.subscribe(listener)
  evaluate.mockClear()
  const first = engine.setValue(['score'], 1.2)
  expect(first.values).toEqual([['score']])
  expect(first.cells).toEqual(['nd_01.value'])
  expect(evaluate).not.toHaveBeenCalled()
  expect(listener).toHaveBeenCalledOnce()
  expect(engine.setValue(['rounded'], 200).cells).toEqual([])
  expect(engine.setValue(['score'], 1.2).cells).toEqual([])
  expect(listener).toHaveBeenCalledOnce()
  stop()
  engine.setValue(['score'], 2.2)
  expect(engine.getState().values.measured).toBe(2)
  expect(evaluate).toHaveBeenCalledExactlyOnceWith([2], expect.anything())
  expect(listener).toHaveBeenCalledOnce()
})

test('exposes evaluated field properties in the current instance state without changing the saved value', () => {
  const schema = single([
    { ...field('nd_01', 'deadline'), type: 'core-fields/date' },
    { ...field('nd_02', 'visit'), type: 'core-fields/date', props: { max: 'deadline' } },
    field('nd_03', 'unrelated'),
  ])
  const engine = createFormEngine(prepare(schema))
  const withoutDeadline = engine.getState().nodes.get('nd_02')
  expect(withoutDeadline?.expressionProps).toEqual({ max: null })
  expect(engine.getState().nodes.get('nd_03')?.expressionProps).toBeUndefined()
  engine.setValue(['visit'], '2026-03-07')
  const change = engine.setValue(['deadline'], '2026-03-06')
  expect(change.nodes).toContain('nd_02')
  expect(engine.getState().nodes.get('nd_02')).toMatchObject({
    value: '2026-03-07', expressionProps: { max: '2026-03-06' },
  })
  expect(withoutDeadline?.expressionProps).toEqual({ max: null })
})

test('applies rules declared for each item of a list property', () => {
  const answers = v.record(v.string(), v.number())
  const shown = (props: Readonly<Record<string, unknown>>) => ['a', 'b'].filter((_, index) => props[`rows.${index}.visible`] !== false)
  const fields = new Map(registry.fields).set('test/rows', {
    exprType: { kind: 'record', fields: { a: 'number', b: 'number' } }, expressions: { 'rows.*.visible': 'boolean' },
    valueSchema: () => answers.nullable(),
    isEmpty: value => value === null,
    resolveValue(value, _props, expressionProps) {
      const kept = Object.entries(answers.parse(value)).filter(([key]) => shown(expressionProps).includes(key))
      return kept.length ? Object.fromEntries(kept) : null
    },
    validatesEmpty: () => true,
    validate: (value, _props, { expressionProps }) => shown(expressionProps).filter(key => !Object.hasOwn(value ?? {}, key))
      .map(key => ({ code: 'test.row', message: 'Missing', path: [key] })),
  })
  const props = { rows: [{ value: 'a' }, { value: 'b', visible: 'extra == true' }] }
  const schema = single([
    { ...field('nd_01', 'extra'), type: 'core-fields/checkbox' },
    { ...field('nd_02', 'amounts'), type: 'test/rows', props },
    field('nd_03', 'second', { value: 'amounts.b' }),
  ])
  const selected = { ...registry, fields: new Map(fields).set('core-fields/number', { exprType: 'number', valueSchema: () => v.number() })
    .set('core-fields/checkbox', { exprType: 'boolean', valueSchema: () => v.boolean() }) }
  const input = prepare(schema, { registry: selected })
  const engine = createFormEngine(input)
  expect(engine.validate('all')).toMatchObject([{ code: 'test.row', path: ['amounts', 'a'] }])
  engine.setValue(['extra'], true)
  engine.setValue(['amounts'], { a: 1, b: 2 })
  expect(engine.getState().nodes.get('nd_02')).toMatchObject({ value: { a: 1, b: 2 }, expressionProps: { 'rows.1.visible': true } })
  expect(engine.getState().nodes.get('nd_03')?.value).toBe(2)
  engine.setValue(['extra'], false)
  expect(engine.getState().nodes.get('nd_02')?.value).toEqual({ a: 1 })
  expect(engine.getState().nodes.get('nd_03')?.value).toBeNull()
  engine.setValue(['amounts'], { a: 5 })
  engine.setValue(['extra'], true)
  expect(engine.getState().nodes.get('nd_02')?.value).toEqual({ a: 5, b: 2 })
  const forged = createFormEngine({ ...input, initialValues: { extra: false, amounts: { a: 1, b: 2 } }, mode: 'submission' })
  expect(forged.collectSubmission()).toMatchObject({ success: true, data: { extra: false, amounts: { a: 1 } } })

  const broken = analyzeForm(single([{ ...field('nd_02', 'amounts'), type: 'test/rows',
    props: { rows: [{ value: 'a', visible: 'missing > 1' }] } }]), selected)
  expect(broken.error).toContainEqual(expect.objectContaining({ code: 'expr.unknown_ref', path: ['nodes', 'nd_02', 'props', 'rows', 0, 'visible'] }))
  const cyclic = analyzeForm(single([{ ...field('nd_02', 'amounts'), type: 'test/rows',
    props: { rows: [{ value: 'a' }, { value: 'b', visible: 'amounts.a > 1' }] } }]), selected)
  expect(cyclic.error).toContainEqual(expect.objectContaining({ code: 'expr.cycle' }))
})

test('supplies field metadata to normalization and validation for browser and submission values', () => {
  const fields = new Map(registry.fields).set('test/catalog', {
    exprType: 'string',
    normalize(raw, _props, data) {
      return typeof raw === 'string' ? String(data?.prefix) + raw.trim() : null
    },
    valueSchema: () => v.string(),
    validate(value, _props, context) {
      const prefix = context.fieldData?.prefix
      return typeof value === 'string' && typeof prefix === 'string' && value.startsWith(prefix)
        ? [] : [{ code: 'test.catalog', message: 'Unexpected format' }]
    },
  })
  const fieldRegistry = { ...registry, fields, fieldData: Object.freeze({ prefix: 'TEST-' }) }
  const schema = single([{ ...field('nd_01', 'value'), type: 'test/catalog' }])
  const input = prepare(schema, { registry: fieldRegistry })
  const editor = createFormEngine(input)
  editor.setValue(['value'], ' one ')
  expect(editor.getState().values).toEqual({ value: 'TEST-one' })
  expect(editor.validate('all')).toEqual([])
  expect(editor.getState()).not.toHaveProperty('fieldData')
  const submission = createFormEngine({ ...input, initialValues: { value: 'two' }, mode: 'submission' })
  expect(submission.collectSubmission()).toMatchObject({ success: true, data: { value: 'TEST-two' } })
})

test('nested repeat state uses the nearest row for edits, defaults and parent expressions', () => {
  const schema = single([
    { id: 'nd_01', kind: 'repeat', type: 'core-fields/repeat', key: 'groups', typeVersion: 1,
      layout: { span: 12 }, props: { min: 2, max: 3 }, children: ['nd_02', 'nd_03'] },
    field('nd_02', 'scale', { default: '2' }),
    { id: 'nd_03', kind: 'repeat', type: 'core-fields/repeat', key: 'rows', typeVersion: 1,
      layout: { span: 12 }, props: { min: 1, max: 2 }, children: ['nd_04', 'nd_05'] },
    field('nd_04', 'amount', { default: '1' }),
    field('nd_05', 'total', { value: '$item.amount * $parent.scale + $index' }),
  ], ['nd_01'])
  const engine = createFormEngine(prepare(schema))
  engine.setValue(['groups', 1, 'scale'], 10)
  expect(engine.getState().nodes.get('nd_05@groups.0.rows.0')?.value).toBe(2)
  expect(engine.getState().nodes.get('nd_05@groups.1.rows.0')?.value).toBe(10)
  engine.addRepeatItem(['groups', 1, 'rows'], 0)
  expect(engine.getState().nodes.get('nd_05@groups.1.rows.1')?.value).toBe(11)
  expect(engine.addRepeatItem(['groups', 1, 'rows']).cells).toEqual([])
  engine.setValue(['groups', 1, 'rows', 1, 'amount'], 4)
  engine.removeRepeatItem(['groups', 1, 'rows'], 0)
  expect(engine.getState().nodes.get('nd_05@groups.1.rows.0')?.value).toBe(40)
  expect(engine.removeRepeatItem(['groups', 1, 'rows'], 0).cells).toEqual([])
})

test('moves a repeating row and its nested answers while recalculating the row position', () => {
  const schema = single([
    { id: 'nd_01', kind: 'repeat', type: 'core-fields/repeat', key: 'groups', typeVersion: 1,
      layout: { span: 12 }, props: { min: 2, max: 3 }, children: ['nd_02', 'nd_03', 'nd_05'] },
    field('nd_02', 'amount'),
    { id: 'nd_03', kind: 'repeat', type: 'core-fields/repeat', key: 'rows', typeVersion: 1,
      layout: { span: 12 }, props: { min: 1, max: 2, count: '1' }, children: ['nd_04'] },
    field('nd_04', 'subtotal'),
    field('nd_05', 'position', { value: '$index + 1' }),
  ], ['nd_01'])
  const fields = new Map(registry.fields).set('core-fields/number', { exprType: 'number', valueSchema: () => v.number() })
  const engine = createFormEngine(prepare(schema, { registry: { ...registry, fields } }))
  const groupKeys = engine.getRepeatItemKeys(['groups'])
  const innerKeys = engine.getRepeatItemKeys(['groups', 0, 'rows'])
  expect(new Set(groupKeys).size).toBe(2)
  expect(innerKeys).toHaveLength(1)
  expect(engine.getRepeatItemKeys(['groups', 0, 'amount'])).toEqual([])
  engine.setValue(['groups', 0, 'amount'], 10)
  engine.setValue(['groups', 1, 'amount'], 20)
  engine.setValue(['groups', 0, 'rows', 0, 'subtotal'], 11)
  engine.setValue(['groups', 1, 'rows', 0, 'subtotal'], 22)
  for (const [from, to] of [[-1, 0], [0, 2], [1, 1], [1, 0.5]] as const) {
    expect(engine.moveRepeatItem(['groups'], from, to).values).toEqual([])
  }
  expect(engine.moveRepeatItem(['groups', 0, 'rows'], 0, 1).values).toEqual([])
  expect(engine.moveRepeatItem(['missing'], 0, 1).values).toEqual([])
  expect(engine.moveRepeatItem(['groups'], 0, 1).values).toContainEqual(['groups'])
  expect(engine.getRepeatItemKeys(['groups'])).toEqual(groupKeys.toReversed())
  expect(engine.getRepeatItemKeys(['groups', 1, 'rows'])).toEqual(innerKeys)
  expect(engine.collectSubmission()).toMatchObject({ success: true, data: { groups: [
    { amount: 20, position: 1, rows: [{ subtotal: 22 }] },
    { amount: 10, position: 2, rows: [{ subtotal: 11 }] },
  ] } })
  const group = schema.nodes.nd_01 ?? expect.unreachable()
  const dynamic = createFormEngine(prepare({ ...schema, nodes: { ...schema.nodes, nd_01: { ...group, props: { count: '2' } } } }))
  const dynamicKeys = dynamic.getRepeatItemKeys(['groups'])
  expect(dynamicKeys).toHaveLength(2)
  expect(dynamic.moveRepeatItem(['groups'], 0, 1).values).toEqual([])
  expect(dynamic.getRepeatItemKeys(['groups'])).toEqual(dynamicKeys)
})

test('keeps snapshots independent and normalizes values with contribution props', () => {
  const schema = single([
    { ...field('nd_01', 'label'), type: 'test/normalized' },
    field('nd_02', 'when', { readonly: 'true', default: '1' }),
  ])
  const engine = createFormEngine(prepare(schema))
  const old = engine.getState()
  engine.setValue(['label'], '   A   ')
  expect(engine.getState().values.label).toBe('WF-A')
  expect(old.values.label).toBeUndefined()
  expect(engine.setValue(['when'], 100).cells).toEqual([])
  expect(engine.setValue(['missing'], 100).cells).toEqual([])
  expect(engine.getState().values.when).toBe(1)
})

test('preserves hidden nested record members on edit and clears to null when nothing is hidden', () => {
  const matrixRegistry: FormEngineInput['registry'] = {
    fields: new Map<string, EngineFieldDefinition>([
      ...registry.fields,
      ['test/matrix', {
        exprType: 'record',
        expressions: { 'cols.*.visible': 'boolean' },
        valueSchema: () => v.record(v.record(v.number())),
        resolveValue(value, _props, exprProps) {
          if (typeof value !== 'object' || value === null || Array.isArray(value)) return value
          const showFeb = exprProps['cols.1.visible'] !== false
          return Object.fromEntries(Object.entries(value as Record<string, Record<string, unknown>>).map(([row, cells]) => [
            row,
            { ...('jan' in cells ? { jan: cells.jan } : {}), ...(showFeb && 'feb' in cells ? { feb: cells.feb } : {}) },
          ]))
        },
      }],
    ]),
    functions: registry.functions,
  }
  const schema = single([
    { ...field('nd_01', 'show_feb'), type: 'core-fields/checkbox' },
    {
      ...field('nd_02', 'm'), type: 'test/matrix',
      props: { cols: [{ key: 'jan' }, { key: 'feb', visible: 'show_feb' }] },
    },
  ])
  const engine = createFormEngine(prepare(schema, {
    registry: matrixRegistry,
    initialValues: { show_feb: true, m: { apples: { jan: 1, feb: 2 } } },
  }))
  engine.setValue(['show_feb'], false)
  engine.setValue(['m'], { apples: { jan: 5 } })
  engine.setValue(['show_feb'], true)
  expect(engine.getState().nodes.get('nd_02')?.value).toEqual({ apples: { jan: 5, feb: 2 } })
  engine.setValue(['m'], null)
  expect(engine.getState().nodes.get('nd_02')?.value).toBeNull()
})

test('evaluates 500 fields and updates a dependent chain within the runtime limits', { tags: ['engine-timing'] }, ({ task }) => {
  const fieldCount = 500
  const warmupRuns = 16
  const nodes = Array.from({ length: fieldCount }, (_, index) => field(
    `nd_${index}`, `n${index}`, index === 0 ? { default: '0' } : { value: `n${index - 1} + 1` },
  ))
  const input = prepare(single(nodes))
  const engine = createFormEngine(input)
  const sample = (run: () => void, limitMs: number) => {
    for (let iteration = 0; iteration < warmupRuns; iteration++) run()
    const samplesMs = Array.from({ length: 11 }, () => {
      const start = performance.now()
      run()
      return performance.now() - start
    })
    const medianMs = samplesMs.toSorted((a, b) => a - b)[5] ?? expect.unreachable('Missing engine timing samples')
    return { samplesMs, medianMs, limitMs }
  }
  const creation = sample(() => { createFormEngine(input) }, 50)
  let next = 10
  const reevaluation = sample(() => { engine.setValue(['n0'], next++) }, 5)
  Object.assign(task.meta, { formEngineTiming: { runtime: task.file.projectName, fieldCount, warmupRuns, creation, reevaluation } })
  expect(creation.medianMs).toBeLessThan(creation.limitMs)
  expect(reevaluation.medianMs).toBeLessThan(reevaluation.limitMs)
  expect(engine.getState().values.n499).toBe(next - 1 + 499)
})
