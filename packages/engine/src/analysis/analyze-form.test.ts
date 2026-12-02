import { v } from '@oxog/vld'
import { emptySchema } from '@wrongform/schema'
import type { FormSchema, Node, NodeId, Page } from '@wrongform/schema'
import { expect, test } from 'vitest'
import { analyzeForm } from './analyze-form.js'
import type { EngineRegistry, FormAnalysis } from './analyze-form.js'
import type { ExprFunctionSignature } from './types.js'
import { evaluateExpression } from '../runtime/interpreter.js'

declare const performance: { now(): number }

const registry: EngineRegistry = {
  fields: new Map([
    ['test/number', { exprType: 'number' }],
    ['test/text', { exprType: 'string' }],
    ['test/date', { exprType: 'date', expressions: { max: 'date' } }],
    ['test/repeat', { exprType: 'record' }],
    ['test/section', { exprType: 'record' }],
  ]),
  functions: new Map<string, ExprFunctionSignature>([
    ['matches', { params: [{ type: 'string' }, { type: 'string' }], returns: 'boolean' }],
    ['filter', {
      params: [{ type: { kind: 'list', item: 'unknown' } }, { type: 'boolean' }],
      returns: 'unknown', itemArgs: { 1: 0 },
    }],
  ]),
}

function field(id: NodeId, key: string, logic?: Node['logic'], type: Node['type'] = 'test/number'): Node {
  return { id, kind: 'field', key, type, typeVersion: 1, props: {}, layout: { span: 12 }, ...(logic && { logic }) }
}

function repeat(id: NodeId, key: string, children: NodeId[], props: Node['props'] = {}): Node {
  return { id, kind: 'repeat', key, children, type: 'test/repeat', typeVersion: 1, props, layout: { span: 12 } }
}

function form(nodes: Node[], children: NodeId[], pages?: Page[]): FormSchema {
  const schema = emptySchema('en')
  return {
    ...schema, nodes: Object.fromEntries(nodes.map(node => [node.id, node])),
    pages: pages ?? [{ id: 'pg_01', children }],
    settings: { ...schema.settings, mode: 'wizard' },
  }
}

function analyzed(schema: FormSchema): FormAnalysis {
  const result = analyzeForm(schema, registry)
  if (!result.success) throw new Error(JSON.stringify(result.error))
  return result.data
}

test.each([
  [[field('nd_01', 'a', { value: 'a' })], ['nd_01.value', 'nd_01.value']],
  [[field('nd_01', 'a', { value: 'b' }), field('nd_02', 'b', { value: 'c' }), field('nd_03', 'c', { value: 'a' })],
    ['nd_01.value', 'nd_02.value', 'nd_03.value', 'nd_01.value']],
  [[field('nd_01', 'a', { visible: 'b > 0' }), field('nd_02', 'b', { visible: 'a > 0' })],
    ['nd_01.visible', 'nd_02.value', 'nd_02.visible', 'nd_01.value', 'nd_01.visible']],
] as const)('detects a closed direct, indirect or visibility cycle (%#)', (nodes, cycle) => {
  const result = analyzeForm(form([...nodes], nodes.map(node => node.id)), registry)
  expect(result.error).toContainEqual(expect.objectContaining({
    code: 'expr.cycle', cycle, message: expect.stringContaining(cycle.join(' → ')),
  }))
})

test('provides authored references and cycle diagnostics to the builder graph while strict analysis rejects', () => {
  const schema = form([field('nd_01', 'a', { value: 'b' }), field('nd_02', 'b', { value: 'a' }),
    field('nd_03', 'c', { visible: 'a > 1' })], ['nd_01', 'nd_02', 'nd_03'])
  expect(analyzeForm(schema, registry).success).toBe(false)
  const graph = analyzeForm(schema, registry, { graph: true })
  if (!graph.success) expect.unreachable('Expected the graph analysis')
  expect(graph.data.diagnostics).toContainEqual(expect.objectContaining({ code: 'expr.cycle' }))
  expect(graph.data.cells.get('nd_03.visible')?.dependencies).toContain('pg_01.visible')
  expect(graph.data.references?.get('nd_03.visible')).toContain('nd_01.value')
  expect(graph.data.references?.get('nd_03.visible')).not.toContain('pg_01.visible')
})

test('repeat, variable and remote dependencies bind to the correct scope', () => {
  const schema = form([
    field('nd_01', 'limit', { default: '2' }),
    repeat('nd_02', 'items', ['nd_03', 'nd_04'], { count: 'limit' }),
    field('nd_03', 'price'),
    repeat('nd_04', 'children', ['nd_05']),
    field('nd_05', 'total', { value: '$parent.price + $var.tax', visible: '$remote.check.valid == true' }),
  ], ['nd_01', 'nd_02'])
  const analysis = analyzed({ ...schema, variables: [{ name: 'tax', value: 'limit * 2' }] })
  expect(analysis.cells.get('nd_05.value')?.dependencies).toEqual(expect.arrayContaining([
    'nd_03.value', 'nd_03.visible', 'nd_03.enabled', '$var.tax', 'nd_05.visible',
  ]))
  expect(analysis.cells.get('nd_02.count')?.dependencies).toContain('nd_01.value')
  expect(analysis.cells.get('nd_05.visible')?.dependencies).toContain('$remote.check')
  expect(analysis.cells.get('nd_03.visible')?.dependencies).toContain('nd_02.count')
  expect(analysis.types.get('$var.tax')).toBe('number')
  expect(analysis.dependents.get('$var.tax')).toContain('nd_05.value')
  expect(analysis.order.indexOf('nd_03.value')).toBeLessThan(analysis.order.indexOf('nd_05.value'))
})

test('allows row variables in the row caption and uses the containing scope for the add button', () => {
  const rows = ['nd_01', 'nd_02'] as const
  const formWithCaption = (addLabel: string) => form([
    field('nd_01', 'total'),
    repeat('nd_02', 'items', ['nd_03'], { itemLabel: { en: 'Item {{ $index + 1 }}' }, addLabel: { en: addLabel } }),
    field('nd_03', 'price'),
  ], [...rows])
  expect(analyzeForm(formWithCaption('Add item {{ total }}'), registry).success).toBe(true)
  expect(analyzeForm(formWithCaption('Add item {{ $index }}'), registry).error).toContainEqual(
    expect.objectContaining({ code: 'expr.unknown_ref', path: ['nodes', 'nd_02', 'props', 'addLabel', 'en', 1] }),
  )
})

test('analyzes contributed text templates in their node scope', () => {
  const fields = new Map(registry.fields).set('test/content', { kind: 'display', exprType: 'record', textTemplates: ['text'] })
  const withText = (source: string) => form([
    repeat('nd_01', 'items', ['nd_02', 'nd_03']), field('nd_02', 'qty'),
    { id: 'nd_03', kind: 'display', type: 'test/content', typeVersion: 1, props: { text: { en: source } }, layout: { span: 12 } },
  ], ['nd_01'])
  expect(analyzeForm(withText('**Total {{ $item.qty }}**'), { ...registry, fields }).success).toBe(true)
  expect(analyzeForm(withText('**Total {{ $item.missing }}**'), { ...registry, fields }).error).toContainEqual(
    expect.objectContaining({ code: 'expr.unknown_ref', path: ['nodes', 'nd_03', 'props', 'text', 'en', 1] }),
  )
})

test('resolves registered field kind and version for each individual node', () => {
  const first = field('nd_01', 'a', undefined, 'test/date')
  const schema = form([
    first,
    { ...field('nd_02', 'b', undefined, 'test/date'), typeVersion: 2, props: { max: 'unavailable()' } },
    { id: 'nd_03', kind: 'display', type: 'test/date', typeVersion: 1, props: {}, layout: { span: 12 } },
  ], ['nd_01', 'nd_02', 'nd_03'])
  const fields: EngineRegistry['fields'] = new Map([
    ['test/date', { exprType: 'date', kind: 'field', version: 1, expressions: { max: 'date' } }],
  ])
  expect(analyzeForm(schema, { ...registry, fields }).error).toEqual([
    expect.objectContaining({ code: 'type.unknown', path: ['nodes', 'nd_02', 'typeVersion'] }),
    expect.objectContaining({ code: 'type.unknown', path: ['nodes', 'nd_03', 'kind'] }),
  ])
})

test('reports a failing contribution return-type callback at the expression path', () => {
  const schema = form([field('nd_01', 'a', { visible: 'test.failure()' })], ['nd_01'])
  const functions = new Map<string, ExprFunctionSignature>([
    ['test.failure', { params: [], returns() { throw new Error('Invalid callback') } }],
  ])
  expect(analyzeForm(schema, { ...registry, functions }).error).toContainEqual(expect.objectContaining({
    code: 'expr.type', severity: 'error', path: ['nodes', 'nd_01', 'logic', 'visible'],
  }))
})

test('types and references from scoped list arguments and known field props are checked', () => {
  const date: Node = {
    ...field('nd_03', 'day', undefined, 'test/date'), props: { max: '$today' }, label: { en: 'Day {{ $item.day }}' },
  }
  const schema = form([repeat('nd_01', 'items', ['nd_03']), date], ['nd_01'])
  const result = analyzed({ ...schema, variables: [{ name: 'days', value: 'filter(items, $item.day <= $today)' }] })
  expect(result.cells.get('$var.days')?.dependencies).toContain('nd_03.value')
  expect(result.types.get('nd_03.props.max')).toBe('date')
  expect(result.inline).toContainEqual(expect.objectContaining({ source: '$item.day', type: 'date' }))
})

test('reports missing references, type errors, invalid patterns and syntax at schema paths', () => {
  const node: Node = {
    ...field('nd_01', 'a', { value: 'missing + 2', visible: '"word"', enabled: 'matches("a", a)', required: '0 +' }),
    kind: 'field', key: 'a', validations: [{ id: 'core-validators/pattern', params: { pattern: '(a+)+', one: { $expr: 'noSuch(1)' } } }],
  }
  const result = analyzeForm(form([node], ['nd_01']), registry)
  expect(result.error).toEqual(expect.arrayContaining([
    expect.objectContaining({ code: 'expr.unknown_ref', path: ['nodes', 'nd_01', 'logic', 'value'] }),
    expect.objectContaining({ code: 'expr.type', path: ['nodes', 'nd_01', 'logic', 'visible'] }),
    expect.objectContaining({ code: 'expr.regex_unsafe', path: ['nodes', 'nd_01', 'logic', 'enabled'] }),
    expect.objectContaining({ code: 'expr.regex_unsafe', path: ['nodes', 'nd_01', 'validations', 0, 'params', 'pattern'] }),
    expect.objectContaining({ code: 'expr.unknown_ref', path: ['nodes', 'nd_01', 'validations', 0, 'params', 'one', '$expr'] }),
    expect.objectContaining({ code: 'expr.syntax', path: ['nodes', 'nd_01', 'logic', 'required'], start: 3, end: 3 }),
  ]))
})

test('only definitely unreachable pages and hidden required fields receive warnings', () => {
  const schema = form(
    [field('nd_01', 'a', { required: true, visible: 'not true' })], [],
    [
      { id: 'pg_01', children: ['nd_01'], next: [{ when: 'true', goto: 'pg_03' }] },
      { id: 'pg_02', children: [] }, { id: 'pg_03', children: [] },
    ],
  )
  expect(analyzed(schema).diagnostics).toEqual(expect.arrayContaining([
    expect.objectContaining({ code: 'page.unreachable', path: ['pages', 1] }),
    expect.objectContaining({ code: 'required.never_visible', path: ['nodes', 'nd_01', 'logic', 'required'] }),
  ]))
})

test('analyzes a 500-field form with per-field expressions in under 50 ms', { tags: ['engine-timing'] }, () => {
  const nodes = Array.from({ length: 500 }, (_, index) => field(`nd_${index}`, `field_${index}`, index === 0
    ? { default: '0' } : { visible: `field_${index - 1} >= 0`, value: `field_${index - 1} + 1` }))
  const schema = form(nodes, nodes.map(node => node.id))
  expect(analyzed(schema).cells.size).toBeGreaterThanOrEqual(2_500)
  for (let warmup = 0; warmup < 4; warmup++) analyzed(schema)
  const elapsed = Array.from({ length: 11 }, () => {
    const start = performance.now()
    analyzed(schema)
    return performance.now() - start
  }).sort((a, b) => a - b)
  expect(elapsed[5]).toBeLessThan(50)
})

test('validates structural issues, enabled types and props before reading expression types', () => {
  const schema = form([field('nd_01', 'a', undefined, 'test/props')], ['nd_01'])
  const fields = new Map(registry.fields).set('test/props', {
    propsSchema: v.object({ selected: v.boolean().default(true) }),
    exprType: props => props.selected === true ? 'string' : 'number',
  })
  expect(analyzeForm(schema, { ...registry, fields }).data?.types.get('nd_01.value')).toBe('string')
  const badProps: Node = { ...field('nd_01', 'a', undefined, 'test/props'), props: { selected: 'bad' } }
  expect(analyzeForm(form([badProps], ['nd_01']), { ...registry, fields }).error).toContainEqual(expect.objectContaining({
    code: 'props.invalid', path: ['nodes', 'nd_01', 'props', 'selected'],
  }))
  fields.set('test/props', { exprType() { throw new Error('Plugin type failed') } })
  expect(analyzeForm(schema, { ...registry, fields }).error).toContainEqual(expect.objectContaining({ code: 'props.invalid' }))
  expect(analyzeForm(schema, registry).error).toContainEqual(expect.objectContaining({ code: 'type.unknown' }))
  expect(analyzeForm(form([], ['nd_01']), registry).error).toContainEqual(expect.objectContaining({ code: 'schema.invalid' }))
})

test('compiles dataset, provider and inline expressions with their own context', () => {
  const schema = form([
    { ...field('nd_01', 'province', undefined, 'test/text'), props: {
      options: [{ value: 'full', label: { en: 'Full' } }],
      optionsSource: { kind: 'dataset', filter: '$row.enabled == true' },
      optionsFilter: '$option.value != ""',
    } },
    { ...field('nd_02', 'city', undefined, 'test/text'), props: {
      optionsSource: { kind: 'dataSource', params: { province: 'province', literal: 'true', ignore: 3 } },
    } },
    { ...field('nd_03', 'code', undefined, 'test/text'), kind: 'field', key: 'code',
      validations: [
        { id: 'core-validators/pattern', params: { pattern: '^WF' }, when: 'city != null' },
        { id: 'test/in-list', params: { city: { $expr: 'city' }, list: ['a'] }, message: { en: '{{province}}' } },
      ],
    },
  ], ['nd_01', 'nd_02', 'nd_03'])
  const result = analyzed({
    ...schema,
    print: { ...schema.print, header: { en: 'Page {{ $page }} of {{ $pages }} for {{ $submission.number }}' } },
    submit: { ...schema.submit, rules: [{ when: '$session.verified.email != null', confirmation: { kind: 'redirect', url: '"https://example.test"' } }] },
  })
  expect(result.cells.get('nd_01.options')?.dependencies).toEqual(['nd_01.options.filter', 'nd_01.options.source'])
  expect(result.cells.get('nd_02.options.source.province')?.dependencies).toContain('nd_01.value')
  expect(result.cells.get('nd_03.validation.0.when')?.dependencies).toContain('nd_02.value')
  expect(result.cells.get('nd_03.validation.1.params.city')?.type).toBe('string')
  expect(result.inline.map(expr => expr.source)).toEqual(expect.arrayContaining(['"https://example.test"', '$page', '$pages', '$submission.number']))
  const pattern: Node = {
    ...field('nd_04', 'empty'), kind: 'field', key: 'empty', validations: [{ id: 'core-validators/pattern' }],
  }
  expect(analyzeForm(form([pattern], ['nd_04']), registry).error?.[0]?.code).toBe('expr.regex_unsafe')
})

test('checks declared validator expression types and preserves undeclared parameter behavior', () => {
  const withParameter = (source: string) => form([
    field('nd_01', 'limit'),
    { ...field('nd_02', 'name', undefined, 'test/text'), kind: 'field', key: 'name',
      validations: [{ id: 'test/length', params: { length: { $expr: source }, other: { $expr: '"other"' } } }],
    },
  ], ['nd_01', 'nd_02'])
  const typed = { ...registry, validators: new Map([['test/length', { expressions: { length: 'number' as const } }]]) }
  const valid = analyzeForm(withParameter('limit + 1'), typed)
  expect(valid.data?.cells.get('nd_02.validation.0.params.length')).toMatchObject({ type: 'number',
    dependencies: expect.arrayContaining(['nd_01.value']) })
  expect(analyzeForm(withParameter('"long"'), typed).error).toEqual([
    expect.objectContaining({ code: 'expr.type', severity: 'error', path: ['nodes', 'nd_02', 'validations', 0, 'params', 'length', '$expr'] }),
  ])
  expect(analyzeForm(withParameter('"long"'), registry).success).toBe(true)
})

test('tracks visibility through hidden containers and conditionally visited pages', () => {
  const section: Node = {
    id: 'nd_01', type: 'test/section', kind: 'section', typeVersion: 1, props: {}, layout: { span: 12 },
    children: ['nd_02'], logic: { visible: 'false', enabled: 'false' },
  }
  const schema = form([section, field('nd_02', 'a', { required: 'true' })], [], [
    { id: 'pg_01', children: ['nd_01'], next: [{ when: 'false', goto: '$submit' }, { when: 'a == 0', goto: 'pg_03' }] },
    { id: 'pg_02', children: [], visible: 'false' }, { id: 'pg_03', children: [] },
  ])
  const result = analyzed(schema)
  expect(result.cells.get('nd_02.enabled')?.dependencies).toEqual(['nd_01.enabled'])
  expect(result.diagnostics).toEqual(expect.arrayContaining([
    expect.objectContaining({ code: 'required.never_visible', path: ['nodes', 'nd_02', 'logic', 'required'] }),
    expect.objectContaining({ code: 'page.unreachable', path: ['pages', 1] }),
  ]))
  expect(result.diagnostics).not.toContainEqual(expect.objectContaining({ code: 'page.unreachable', path: ['pages', 2] }))
})

test('carries datetime type information from a compiled cell into the interpreter', () => {
  const fields = new Map(registry.fields).set('test/datetime', { exprType: 'datetime' })
  const schema = form([
    field('nd_01', 'start', undefined, 'test/datetime'),
    field('nd_02', 'result', { visible: 'start > $now' }),
  ], ['nd_01', 'nd_02'])
  const cell = analyzeForm(schema, { ...registry, fields }).data?.cells.get('nd_02.visible')
  expect(cell?.datetimeExpressions?.size).toBe(2)
  if (!cell?.ast) throw new Error('Expected a compiled visibility rule')
  expect(evaluateExpression(cell.ast, {
    values: { start: '2026-11-29T23:50:00-01:00' }, context: { now: '2026-11-30T00:00:00Z' }, locale: 'en',
    functions: new Map(), typeOf: expression => cell.datetimeExpressions?.has(expression) ? 'datetime' : undefined,
  })).toEqual({ value: true, diagnostics: [] })
})
