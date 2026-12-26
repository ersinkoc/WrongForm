import { v } from '@oxog/vld'
import { emptySchema } from '@wrongform/schema'
import type { FormSchema, Node } from '@wrongform/schema'
import { expect, test } from 'vitest'
import { analyzeForm } from '../analysis/analyze-form.js'
import type { EngineFieldDefinition, EngineRegistry } from '../analysis/analyze-form.js'
import { standardFunctions } from '../stdlib/index.js'
import { createSubmissionFormEngine } from '../submission.js'
import { createFormEngine } from './form-engine.js'
import type { FormEngineInput } from './form-engine.js'

const registry: EngineRegistry = {
  fields: new Map<string, EngineFieldDefinition>([['test/text', { exprType: 'string', valueSchema: () => v.string() }],
    ['test/number', { exprType: 'number', valueSchema: () => v.number() }],
    ['test/repeat', { exprType: 'record' }],
    ['test/multi', { exprType: { kind: 'list', item: 'string' }, valueSchema: () => v.array(v.string()) }]]),
  functions: new Map(standardFunctions.map(definition => [definition.name, definition])),
}

function field(id: Node['id'], key: string, props: Node['props'] = {}): Extract<Node, { kind: 'field' }> {
  return { id, key, kind: 'field', type: 'test/text', typeVersion: 1, props, layout: { span: 12 } }
}

function sourceInput(nodes: Node[], overrides?: Partial<FormEngineInput>): FormEngineInput {
  const descendants = new Set(nodes.flatMap(node => node.kind === 'repeat' || node.kind === 'section' ? node.children : []))
  const schema: FormSchema = {
    ...emptySchema('en'), nodes: Object.fromEntries(nodes.map(node => [node.id, node])),
    pages: [{ id: 'pg_01', children: nodes.filter(node => !descendants.has(node.id)).map(node => node.id) }],
  }
  const selected = overrides?.registry ?? registry
  const analysis = analyzeForm(schema, selected)
  if (!analysis.success) throw new Error(JSON.stringify(analysis.error))
  return { schema, analysis: analysis.data, registry: selected,
    context: { now: '2026-11-30T00:00:00Z', timezone: 'UTC', locale: 'en' }, ...overrides }
}

function build(nodes: Node[], overrides?: Partial<FormEngineInput>) {
  return createFormEngine(sourceInput(nodes, overrides))
}

test('a provider result must match the current params before clearing a missing selection', () => {
  const engine = build([
    field('nd_01', 'country'),
    field('nd_02', 'city', { optionsSource: { kind: 'dataSource', id: 'test/cities', params: { country: 'country' } } }),
    { ...field('nd_03', 'city_label'), logic: { value: 'label(city)' } },
  ], { initialValues: { country: 'TR', city: 'ank' } })
  const first = engine.getOptionsRequest(['city'])
  expect(first).toEqual({ kind: 'dataSource', id: 'test/cities', params: { country: 'TR' } })
  if (!first || first.kind !== 'dataSource') throw new Error('Missing provider request')
  expect(engine.collectSubmission().error).toContainEqual(expect.objectContaining({ code: 'core.options_pending', path: ['city'] }))
  engine.setValue(['country'], 'EE')
  expect(engine.setOptions(['city'], { ...first, options: [{ value: 'ank', label: { en: 'Ankara' } }] }).cells).toEqual([])
  expect(engine.getState().values.city).toBe('ank')
  const next = engine.getOptionsRequest(['city'])
  if (!next || next.kind !== 'dataSource') throw new Error('Missing changed request')
  expect(engine.setOptions(['city'], { ...next, options: [{ value: 'tll', label: { en: 'Tallinn' } }] }).clearedOptions).toEqual([['city']])
  expect(engine.getState().values.city).toBeNull()
  engine.setValue(['city'], 'tll')
  expect(engine.getState().nodes.get('nd_02')?.options).toEqual([{ value: 'tll', label: { en: 'Tallinn' } }])
  expect(engine.getState().values.city_label).toBe('Tallinn')
})

test('projects provider parameters only for an active choice in its repeat row', () => {
  const props = { optionsSource: { kind: 'dataSource', id: 'test/cities', params: { country: '$item.country' } } }
  const engine = createSubmissionFormEngine(sourceInput([
    { id: 'nd_01', kind: 'repeat', key: 'rows', type: 'test/repeat', typeVersion: 1,
      props: { min: 2 }, layout: { span: 12 }, children: ['nd_02', 'nd_03'] },
    field('nd_02', 'country'),
    { ...field('nd_03', 'city', props), logic: { visible: '$item.country != "XX"', enabled: '$item.country != "DE"' } },
    field('nd_04', 'other'),
  ], { initialValues: { rows: [{ country: 'TR' }, { country: 'XX' }, { country: 'DE' }] } }))
  expect(engine.prepareDataSourceOptions(['rows', 0, 'city'])).toEqual({ kind: 'dataSource', id: 'test/cities', params: { country: 'TR' } })
  expect(engine.prepareDataSourceOptions(['rows', 1, 'city'])).toBeUndefined()
  expect(engine.prepareDataSourceOptions(['rows', 2, 'city'])).toBeUndefined()
  expect(engine.prepareDataSourceOptions(['rows', 3, 'city'])).toBeUndefined()
  expect(engine.prepareDataSourceOptions(['other'])).toBeUndefined()
})

test('dataset rows and option presentation filters use their own scopes', () => {
  const engine = build([
    { ...field('nd_01', 'selected', {
      optionsSource: { kind: 'dataset', datasetKey: 'cities', valueColumn: 'id', labelColumn: 'name', filter: '$row.active == true' },
      optionsFilter: '$option.value != "2"',
    }), type: 'test/multi' },
  ], { initialValues: { selected: ['1', '2', '3'] } })
  expect(engine.getOptionsRequest(['selected'])).toEqual({ kind: 'dataset', key: 'cities' })
  engine.setOptions(['selected'], { kind: 'dataset', key: 'cities', rows: [
    { id: 1, name: 'Tallinn', active: true }, { id: 2, name: { en: 'Tartu' }, active: true },
    { id: 3, name: 'Hidden', active: false }, { id: null, name: 'Invalid', active: true },
  ] })
  expect(engine.getState().values.selected).toEqual(['1', '2'])
  expect(engine.getState().nodes.get('nd_01')?.options).toEqual([{ value: '1', label: { en: 'Tallinn' } }])
  expect(engine.collectSubmission().data?.selected).toEqual(['1', '2'])
})

test('projects dataset rows with live answers without replacing a stored selection', () => {
  const source = { kind: 'dataset', datasetKey: 'cities', valueColumn: 'code', labelColumn: 'name', filter: '$row.country == country' }
  const engine = createSubmissionFormEngine(sourceInput([
    field('nd_01', 'country'),
    field('nd_02', 'city', { optionsSource: source }),
  ], { initialValues: { country: 'TR', city: '6' } }))
  const projection = engine.prepareDatasetOptions(['city'])
  expect(projection?.source).toEqual(source)
  expect(projection?.selected).toEqual(['6'])
  expect(projection?.project([
    { code: 34, name: 'İstanbul', country: 'TR', internal: 'x' },
    { code: 372, name: 'Tallinn', country: 'EE' },
  ])).toEqual([{ value: '34', label: { en: 'İstanbul' } }])
  expect(engine.getState().values.city).toBe('6')
  expect(engine.prepareDatasetOptions(['country'])).toBeUndefined()
  engine.setOptions(['city'], { kind: 'dataset', key: 'cities', options: [{ value: '6', label: { en: 'Ankara' } }] })
  expect(engine.getState().nodes.get('nd_02')?.options).toEqual([{ value: '6', label: { en: 'Ankara' } }])
  expect(engine.getState().values.city).toBe('6')
})

test('remote results update dependent expressions and cannot be reused for different inputs', () => {
  const remoteRegistry: EngineRegistry = { ...registry, remoteValidators: new Set(['test/lookup']) }
  const engine = build([
    field('nd_01', 'group'),
    { ...field('nd_02', 'code'), kind: 'field', key: 'code',
      validations: [{ id: 'test/lookup', params: { group: { $expr: 'group' } } }] },
    { ...field('nd_03', 'verified'), logic: { visible: '$remote.lookup.valid == true' } },
  ], { initialValues: { group: 'A', code: 'WF-21' }, registry: remoteRegistry })
  expect(engine.validate('all')).toContainEqual(expect.objectContaining({ code: 'core.remote_pending', path: ['code'] }))
  const request = engine.getRemoteRequest('test/lookup', ['code'])
  expect(request?.params).toEqual({ group: 'A' })
  engine.setRemote('test/lookup', ['code'], { status: 'done', valid: true, data: { result: true } }, request)
  expect(engine.getState().nodes.get('nd_03')?.visible).toBe(true)
  expect(engine.getState().remote).toHaveLength(1)
  expect(engine.collectSubmission().success).toBe(true)
  engine.setValue(['group'], 'B')
  expect(engine.getState().nodes.get('nd_03')?.visible).toBe(false)
  expect(engine.getState().remote).toEqual([])
  expect(engine.setRemote('test/lookup', ['code'], { status: 'done', valid: true, data: null }, request).nodes).toEqual([])
  engine.setRemote('test/lookup', ['code'], { status: 'done', valid: false, data: null, messageKey: 'test.invalid' })
  expect(engine.collectSubmission().error).toEqual([{ code: 'core.remote_invalid', message: 'test.invalid', path: ['code'] }])
  engine.setRemote('test/lookup', ['code'], { status: 'error', valid: null, data: null })
  expect(engine.validate('all')[0]?.code).toBe('core.remote_error')
})

test('resolves remote names by field and repeat row without falling back through an ambiguous result', () => {
  const first = 'test/lookup'
  const second = 'other-test/lookup'
  const remoteRegistry: EngineRegistry = { ...registry, remoteValidators: new Set([first, second]) }
  const required = { required: '$remote.lookup.valid == true' }
  const engine = build([
    { ...field('nd_01', 'root_code'), validations: [{ id: first }] },
    { id: 'nd_02', kind: 'repeat', key: 'rows', type: 'test/repeat', typeVersion: 1,
      props: { min: 2 }, layout: { span: 12 }, children: ['nd_03', 'nd_04', 'nd_05'] },
    { ...field('nd_03', 'first_code'), logic: required, validations: [{ id: first }] },
    { ...field('nd_04', 'second_code'), logic: required, validations: [{ id: second }] },
    { ...field('nd_05', 'observed'), logic: { value: '$remote.lookup.data.label' } },
  ], {
    initialValues: { root_code: 'root', rows: [{ first_code: 'A', second_code: 'B' }, { first_code: 'C' }] },
    registry: remoteRegistry,
  })
  const observed = (index: number) => engine.getState().nodes.get(`nd_05@rows.${index}`)?.value
  engine.setRemote(first, ['root_code'], { status: 'done', valid: true, data: { label: 'parent' } })
  expect(observed(0)).toBe('parent')
  expect(observed(1)).toBe('parent')

  engine.setRemote(first, ['rows', 0, 'first_code'], { status: 'done', valid: true, data: { label: 'first row' } })
  expect(observed(0)).toBe('first row')
  expect(observed(1)).toBe('parent')

  engine.setRemote(second, ['rows', 0, 'second_code'], { status: 'done', valid: false, data: null })
  expect(observed(0)).toBeNull()
  expect(observed(1)).toBe('parent')
  expect(engine.getState().nodes.get('nd_03@rows.0')?.required).toBe(true)
  expect(engine.getState().nodes.get('nd_04@rows.0')?.required).toBe(false)
})

test('uses the authored remote error only for a rejected answer', () => {
  const remoteRegistry: EngineRegistry = { ...registry, remoteValidators: new Set(['test/lookup']) }
  const message = { en: 'Enter an eligible code.' }
  const engine = build([
    { ...field('nd_01', 'code'), kind: 'field', key: 'code', validations: [{ id: 'test/lookup', message }] },
  ], { initialValues: { code: 'WF-21' }, registry: remoteRegistry })
  expect(engine.validate('all')).toEqual([{ code: 'core.remote_pending', message: 'core.remote_pending', path: ['code'] }])
  engine.setRemote('test/lookup', ['code'], { status: 'done', valid: false, data: null, messageKey: 'test.invalid' })
  expect(engine.validate('all')).toEqual([{ code: 'core.remote_invalid', message, path: ['code'] }])
  engine.setRemote('test/lookup', ['code'], { status: 'error', valid: null, data: null })
  expect(engine.validate('all')).toEqual([{ code: 'core.remote_error', message: 'core.remote_error', path: ['code'] }])
})

test('labels resolve dynamically indexed fields and actual rows in lazy list calls', () => {
  const engine = build([
    { ...field('nd_01', 'index'), type: 'test/number' },
    { id: 'nd_02', kind: 'repeat', key: 'rows', type: 'test/repeat', typeVersion: 1,
      props: { min: 2 }, layout: { span: 12 }, children: ['nd_03'] },
    field('nd_03', 'choice', { options: [{ value: 'a', label: { en: 'Alpha' } }, { value: 'b', label: { en: 'Beta' } }] }),
  ], { initialValues: { index: 1, rows: [{ choice: 'a' }, { choice: 'b' }] } })
  expect(engine.interpolate({ en: '{{ label(rows[index].choice) }} {{ map(rows, label($item.choice)) }}' }))
    .toBe('Beta ["Alpha","Beta"]')
})

test('clears forged dynamic option values inside a dynamic-count repeat', () => {
  const input = sourceInput([
    { ...field('nd_01', 'count'), type: 'test/number' },
    { id: 'nd_02', kind: 'repeat', key: 'rows', type: 'test/repeat', typeVersion: 1,
      props: { count: 'count' }, layout: { span: 12 }, children: ['nd_03'] },
    field('nd_03', 'city', { optionsSource: { kind: 'dataSource', id: 'test/cities', params: {} } }),
  ], { initialValues: { count: 2, rows: [{ city: 'forged' }, { city: 'tll' }] } })
  expect(input.analysis.cells.get('nd_03.value')?.dependencies).toEqual(expect.arrayContaining(['nd_03.options.source', 'nd_02.count']))
  expect(input.analysis.order.indexOf('nd_03.options.source')).toBeLessThan(input.analysis.order.indexOf('nd_03.value'))
  const engine = createFormEngine(input)
  const first = engine.getOptionsRequest(['rows', 0, 'city'])
  const second = engine.getOptionsRequest(['rows', 1, 'city'])
  if (!first || first.kind !== 'dataSource' || !second || second.kind !== 'dataSource') throw new Error('Missing provider request')
  const options = [{ value: 'tll', label: { en: 'Tallinn' } }]
  expect(engine.setOptions(['rows', 0, 'city'], { ...first, options }).clearedOptions).toEqual([['rows', 0, 'city']])
  expect(engine.setOptions(['rows', 1, 'city'], { ...second, options }).clearedOptions).toBeUndefined()
  expect(engine.collectSubmission().data?.rows).toEqual([{ city: null }, { city: 'tll' }])
})
