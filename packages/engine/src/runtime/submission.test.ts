import { v } from '@oxog/vld'
import { emptySchema, fileRefSchema } from '@wrongform/schema'
import type { FieldNode, FormSchema, Node, Page } from '@wrongform/schema'
import { expect, test, vi } from 'vitest'
import { analyzeForm } from '../analysis/analyze-form.js'
import type { EngineFieldDefinition } from '../analysis/analyze-form.js'
import { exampleSchema } from '../fixtures/example.js'
import { standardFunctions } from '../stdlib/index.js'
import { createSubmissionFormEngine } from '../submission.js'
import { createFormEngine } from './form-engine.js'
import type { FormEngineInput } from './form-engine.js'
import type { FieldValidationContext } from './validation.js'

const functions = new Map(standardFunctions.map(definition => [definition.name, definition]))
const fields = new Map<string, EngineFieldDefinition>([
  ['core-fields/radio', { exprType: 'string', valueSchema: () => v.string() }],
  ['core-fields/text', { exprType: 'string', valueSchema: () => v.string() }],
  ['core-fields/number', { exprType: 'number', valueSchema: () => v.number() }],
  ['core-fields/date', { exprType: 'date', valueSchema: () => v.iso.date(), expressions: { max: 'date' } }],
  ['core-fields/checkbox', { exprType: 'boolean', valueSchema: () => v.boolean(), isEmpty: value => value !== true }],
  ['core-fields/repeat', { exprType: 'record' }],
  ['test/file', { exprType: 'file', valueSchema: () => fileRefSchema }],
])

function engineInput(schema: FormSchema, overrides?: Partial<FormEngineInput>): FormEngineInput {
  const registry = overrides?.registry ?? { fields, functions }
  const analysis = analyzeForm(schema, registry)
  if (!analysis.success) throw new Error(JSON.stringify(analysis.error))
  return { schema, analysis: analysis.data, registry,
    context: { now: '2026-11-29T22:30:00Z', timezone: 'Europe/Istanbul', locale: 'tr' }, ...overrides }
}

function engine(schema: FormSchema, overrides?: Partial<FormEngineInput>) {
  return createFormEngine(engineInput(schema, overrides))
}

function node(id: Node['id'], key: string, logic: Node['logic'] = {}): FieldNode {
  return { id, key, type: 'core-fields/text', kind: 'field', typeVersion: 1, props: {}, layout: { span: 12 }, logic }
}

function form(nodes: Node[], pages: Page[]): FormSchema {
  const schema = emptySchema('en')
  return { ...schema, nodes: Object.fromEntries(nodes.map(node => [node.id, node])), pages,
    settings: { ...schema.settings, mode: pages.length > 1 ? 'wizard' : 'single' } }
}

test('wizard validates on advance, records the real branch and builds a plain-text summary', () => {
  const form = engine(exampleSchema)
  expect(form.getNavigation()).toEqual({ current: 'pg_01', next: 'pg_03', previous: null, history: ['pg_01'] })
  expect(form.getState().nodes.get('nd_01')?.issues).toEqual([])
  expect(form.getState().pages.get('pg_01')?.visited).toBe(true)
  form.enterPage('pg_02')
  expect(form.getState().pages.get('pg_02')?.visited).toBe(false)
  expect(form.nextPage()).toBe('pg_01')
  expect(form.getState().nodes.get('nd_01')?.issues[0]?.code).toBe('core.required')
  form.setValue(['marital_status'], 'single')
  expect(form.nextPage()).toBe('pg_03')
  expect(form.getNavigation()).toEqual({ current: 'pg_03', next: '$submit', previous: 'pg_01', history: ['pg_01', 'pg_03'] })
  expect(form.previousPage()).toBe('pg_01')
  expect(form.getNavigation().history).toEqual(['pg_01'])
  expect(form.nextPage()).toBe('pg_03')
  form.setValue(['kvkk_consent'], true)
  expect(form.nextPage()).toBe('$submit')
  expect(form.collectSubmission().data).toMatchObject({ marital_status: 'single', child_count: 0, kvkk_consent: true })
  expect(Object.hasOwn(form.collectSubmission().data ?? {}, 'children')).toBe(false)
  expect(form.interpolate({ tr: '{{ label(marital_status) }} {{ $today }} <b>\n{{ unknown }}' }))
    .toBe('Bekar 2026-11-30 <b>\n')
})

test('exposes the current submission route without visiting skipped pages', () => {
  const form = engine(exampleSchema, { initialValues: { marital_status: 'single' } })
  expect(form.getSubmissionPages()).toEqual(['pg_01', 'pg_03'])
  form.setValue(['child_count'], 1)
  expect(form.getSubmissionPages()).toEqual(['pg_01', 'pg_02', 'pg_03'])
  expect(form.getNavigation().history).toEqual(['pg_01'])
})

test('restores a saved wizard step only along the current draft route', () => {
  const values = { marital_status: 'single', kvkk_consent: true }
  const restored = engine(exampleSchema, { initialValues: values, initialPage: 'pg_03' })
  expect(restored.getNavigation()).toEqual({ current: 'pg_03', next: '$submit', previous: 'pg_01', history: ['pg_01', 'pg_03'] })
  expect(restored.getState().pages.get('pg_03')?.visited).toBe(true)
  expect(restored.getState().pages.get('pg_02')?.visited).toBe(false)
  const skipped = engine(exampleSchema, { initialValues: values, initialPage: 'pg_02' })
  expect(skipped.getNavigation().history).toEqual(['pg_01'])
  const unknown = engine(exampleSchema, { initialValues: values, initialPage: 'pg_04' })
  expect(unknown.getNavigation().history).toEqual(['pg_01'])
})

test('server replay discards hidden, disabled, excess repeat and skipped page data', () => {
  const schema = form([
    node('nd_01', 'switcher'), node('nd_02', 'hidden', { visible: 'false', required: true }),
    node('nd_03', 'disabled', { enabled: 'false', required: true }), node('nd_04', 'skipped', { required: true }),
    node('nd_05', 'derived', { value: 'concat(switcher, "-kept")' }),
    { id: 'nd_06', kind: 'repeat', key: 'rows', type: 'core-fields/repeat', typeVersion: 1,
      layout: { span: 12 }, props: { min: 0, max: 2, count: '1' }, children: ['nd_07'] },
    node('nd_07', 'name', { required: true }),
  ], [
    { id: 'pg_01', children: ['nd_01', 'nd_02', 'nd_03'], next: [{ when: 'switcher == "done"', goto: 'pg_03' }] },
    { id: 'pg_02', children: ['nd_04'] },
    { id: 'pg_03', children: ['nd_05', 'nd_06'] },
  ])
  const values = { switcher: 'done', hidden: 'discard', disabled: 'discard', skipped: 7, derived: 'fake',
    rows: [{ name: 'Ada' }, { name: 'discard' }], unknown: 'discard' }
  expect(engine(schema, { initialValues: values }).collectSubmission().error).toContainEqual(expect.objectContaining({
    code: 'core.page_unvisited', path: ['pg_03'],
  }))
  const submission = createSubmissionFormEngine(engineInput(schema, { initialValues: values }))
  expect(submission.collectSubmission().data).toEqual({ switcher: 'done', derived: 'done-kept', rows: [{ name: 'Ada' }] })
  expect(submission.getActiveSubmission()?.values).toEqual({ switcher: 'done', derived: 'done-kept', rows: [{ name: 'Ada' }] })
  expect(submission.getActiveSubmission()?.fields.map(({ node, context }) => [node.key, context.path])).toEqual([
    ['switcher', ['switcher']], ['derived', ['derived']], ['name', ['rows', 0, 'name']],
  ])
})

test('uses server-owned prefill and URL inputs for computed answers', () => {
  const schema = form([
    node('nd_01', 'prefilled', { value: '$link.prefill.campaign' }),
    node('nd_02', 'link_value', { value: '$link.url.campaign' }),
  ], [{ id: 'pg_01', children: ['nd_01', 'nd_02'] }])
  const context = { now: '2026-11-29T22:30:00Z', timezone: 'UTC', locale: 'en', link: {
    prefill: { campaign: 'invited' }, url: { campaign: 'newsletter' },
  } }
  const state = engine(schema, { mode: 'submission', context, initialValues: { prefilled: 'forged', link_value: 'forged' } })
  expect(state.collectSubmission().data).toEqual({ prefilled: 'invited', link_value: 'newsletter' })
})

test('offers visible active values from the same nested repeat instance to validators', () => {
  const schema = form([
    { id: 'nd_01', kind: 'repeat', key: 'groups', type: 'core-fields/repeat', typeVersion: 1,
      layout: { span: 12 }, props: { min: 0, max: 3 }, children: ['nd_02'] },
    { id: 'nd_02', kind: 'repeat', key: 'rows', type: 'core-fields/repeat', typeVersion: 1,
      layout: { span: 12 }, props: { min: 0, max: 4 }, children: ['nd_03', 'nd_04'] },
    { ...node('nd_03', 'active'), type: 'core-fields/checkbox' },
    { ...node('nd_04', 'code', { visible: '$item.active' }), validations: [{ id: 'example/unique' }] },
  ], [{ id: 'pg_01', children: ['nd_01'] }])
  const unique = { paramsSchema: v.strictObject({}), appliesTo: ['string'] as const,
    validate(value: unknown, _params: unknown, context: FieldValidationContext) {
      return context.siblingValues?.().some(sibling => sibling === value) ? { code: 'example.duplicate', message: 'Duplicate' } : null
    },
  }
  const state = engine(schema, { registry: { fields, functions, validators: new Map([['example/unique', unique]]) }, initialValues: {
    groups: [{ rows: [{ active: true, code: 'first' }, { active: true, code: 'first' }, { active: false, code: 'ignored' }] },
      { rows: [{ active: true, code: 'first' }, { active: true, code: 'ignored' }, { active: false, code: 'ignored' }] }],
  } })
  expect(state.validate('all').map(issue => issue.path)).toEqual([
    ['groups', 0, 'rows', 0, 'code'], ['groups', 0, 'rows', 1, 'code'],
  ])
  state.removeRepeatItem(['groups', 0, 'rows'], 1)
  expect(state.validate('all')).toEqual([])
})

test('validation order applies emptiness, vld, field and conditional contributions', () => {
  const fieldValidation = vi.fn(() => [{ code: 'field.test', message: 'example.field' }])
  const secondary = vi.fn(() => ({ code: 'field.secondary', message: 'example.secondary' }))
  const registry = {
    functions,
    fields: new Map(fields).set('test/file', {
      exprType: 'file', valueSchema: () => fileRefSchema, validate: fieldValidation,
    }),
    validators: new Map([['test/secondary', { paramsSchema: v.object({ minimum: v.number() }), validate: secondary }]]),
  }
  const schema = form([
    { ...node('nd_01', 'proof', { required: true }), kind: 'field', key: 'proof', type: 'test/file',
      validations: [{ id: 'test/secondary', params: { minimum: { $expr: '2 + 3' } }, when: 'true', message: { en: 'Custom' } }] },
    node('nd_02', 'unused'),
  ], [{ id: 'pg_01', children: ['nd_01', 'nd_02'] }])
  const formEngine = engine(schema, { registry })
  expect(formEngine.validate({ path: ['proof'] }).map(issue => issue.code)).toEqual(['core.required'])
  formEngine.setValue(['proof'], { name: 'missing' })
  expect(formEngine.validate('all').map(issue => issue.code)).toContain('core.value_invalid')
  expect(fieldValidation).not.toHaveBeenCalled()
  expect(secondary).not.toHaveBeenCalled()
  formEngine.setValue(['proof'], { fileId: 'fil_01', name: 'A', mime: 'text/plain', size: 2 })
  expect(formEngine.validate({ page: 'pg_01' })).toEqual([
    { code: 'field.test', message: 'example.field', path: ['proof'] },
    { code: 'field.secondary', message: { en: 'Custom' }, path: ['proof'] },
  ])
  expect(secondary).toHaveBeenCalledWith(expect.anything(), { minimum: 5 }, expect.anything())
})

test('replay fails a navigation loop and skips a hidden branch destination', () => {
  const nodes = [node('nd_01', 'a'), node('nd_02', 'b'), node('nd_03', 'c')]
  const pages: Page[] = [
    { id: 'pg_01', children: ['nd_01'], next: [{ when: 'true', goto: 'pg_02' }] },
    { id: 'pg_02', children: ['nd_02'], visible: 'false' },
    { id: 'pg_03', children: ['nd_03'], next: [{ when: 'true', goto: 'pg_01' }] },
  ]
  expect(engine(form(nodes, pages), { mode: 'submission' }).collectSubmission().error)
    .toContainEqual(expect.objectContaining({ code: 'core.navigation_cycle' }))
  const shown = engine(form(nodes, pages))
  expect(shown.getNavigation().next).toBe('pg_03')
  expect(shown.nextPage()).toBe('pg_03')
  expect(shown.getNavigation().next).toBeNull()
  expect(shown.nextPage()).toBe('pg_03')
  expect(shown.previousPage()).toBe('pg_01')
  expect(shown.previousPage()).toBeNull()
})

test('text interpolation uses the repeat row, fallback locale and injected print context', () => {
  const formEngine = engine(exampleSchema, { context: {
    now: '2026-11-30T00:00:00Z', timezone: 'UTC', locale: 'en',
    page: 3, pages: 4, submission: { number: 'WF-21' },
  } })
  formEngine.setValue(['child_count'], 2)
  formEngine.setValue(['children', 1, 'name'], 'Ada')
  expect(formEngine.interpolate({ tr: 'Ad {{ $index + 1 }} {{ $item.name }}' }, ['children', 1])).toBe('Ad 2 Ada')
  expect(formEngine.interpolate({ en: '{{ $page }} / {{ $pages }} {{ $submission.number }} {{ [1, 2] }} {{ )) }}' }))
    .toBe('3 / 4 WF-21 [1,2] ')
})

test('resolves pending options before the current field validator and recomputes the reachable route', () => {
  const rule = { id: 'fixture/check', params: { answer: { $expr: 'choice' } } } as const
  const schema = form([
    { ...node('nd_01', 'choice'), type: 'core-fields/radio', validations: [rule],
      props: { optionsSource: { kind: 'dataSource', id: 'fixture/options', params: { region: '"east"' } } } },
    { ...node('nd_02', 'hidden', { visible: 'false' }), validations: [{ id: 'fixture/check' }] },
    { ...node('nd_03', 'disabled', { enabled: 'false' }), validations: [{ id: 'fixture/check' }] },
    { ...node('nd_04', 'optional'), validations: [{ id: 'fixture/check' }] },
    { ...node('nd_05', 'branch'), validations: [{ id: 'fixture/check' }] },
    { ...node('nd_06', 'conditional'), validations: [{ id: 'fixture/check', when: 'false' }] },
    { id: 'nd_07', kind: 'repeat', key: 'rows', type: 'core-fields/repeat', typeVersion: 1,
      layout: { span: 12 }, props: { min: 0, max: 2, count: '1' }, children: ['nd_08'] },
    { ...node('nd_08', 'accepted'), validations: [{ id: 'fixture/check', params: { answer: { $expr: '$item.accepted' } } }] },
  ], [
    { id: 'pg_01', children: ['nd_01', 'nd_02', 'nd_03', 'nd_04'],
      next: [{ when: '$remote.check.valid == true', goto: 'pg_03' }] },
    { id: 'pg_02', children: ['nd_05'], next: [{ when: 'true', goto: '$submit' }] },
    { id: 'pg_03', children: ['nd_06', 'nd_07'] },
  ])
  const runner = createSubmissionFormEngine(engineInput(schema, {
    registry: { fields, functions, remoteValidators: new Set(['fixture/check']) },
    initialValues: { choice: 'ankara', hidden: 'hidden', disabled: 'disabled', branch: 'old route', conditional: 'no rule',
      rows: [{ accepted: 'first' }, { accepted: 'ignored' }] },
  }))
  const pending = runner.getPendingSubmissionContribution()
  expect(pending).toEqual({ kind: 'options', path: ['choice'],
    request: { kind: 'dataSource', id: 'fixture/options', params: { region: 'east' } } })
  if (pending?.kind !== 'options' || pending.request.kind !== 'dataSource') throw new Error('Expected data source request')
  runner.setOptions(pending.path, { ...pending.request, options: [{ value: 'ankara', label: { en: 'Ankara' } }] })

  const check = runner.getPendingSubmissionContribution()
  expect(check).toEqual({ kind: 'remote',
    request: { path: ['choice'], validatorId: 'fixture/check', value: 'ankara', params: { answer: 'ankara' } } })
  if (check?.kind !== 'remote') throw new Error('Expected validation request')
  runner.setRemote(check.request.validatorId, check.request.path, { status: 'done', valid: true, data: null }, check.request)

  const row = runner.getPendingSubmissionContribution()
  expect(row).toEqual({ kind: 'remote',
    request: { path: ['rows', 0, 'accepted'], validatorId: 'fixture/check', value: 'first', params: { answer: 'first' } } })
  if (row?.kind !== 'remote') throw new Error('Expected row validation request')
  runner.setRemote(row.request.validatorId, row.request.path, { status: 'done', valid: true, data: null }, row.request)
  expect(runner.getPendingSubmissionContribution()).toBeUndefined()
  expect(runner.collectSubmission().data).toEqual({ choice: 'ankara', optional: null, conditional: 'no rule', rows: [{ accepted: 'first' }] })
})

test('requests remote validation again only when a resolved parameter or answer changes', () => {
  const schema = form([
    node('nd_01', 'region'),
    { ...node('nd_02', 'answer'), validations: [{ id: 'fixture/check', params: { region: { $expr: 'region' } } }] },
  ], [{ id: 'pg_01', children: ['nd_01', 'nd_02'] }])
  const runner = createSubmissionFormEngine(engineInput(schema, { registry: { fields, functions, remoteValidators: new Set(['fixture/check']) },
    initialValues: { region: 'east', answer: 'done' } }))
  const first = runner.getPendingSubmissionContribution()
  if (first?.kind !== 'remote') throw new Error('Expected validation request')
  runner.setRemote(first.request.validatorId, first.request.path, { status: 'error', valid: null, data: null }, first.request)
  expect(runner.getPendingSubmissionContribution()).toBeUndefined()
  expect(runner.collectSubmission().error).toContainEqual({ path: ['answer'], code: 'core.remote_error', message: 'core.remote_error' })
  runner.setValue(['region'], 'west')
  runner.setRemote(first.request.validatorId, first.request.path, { status: 'done', valid: true, data: null }, first.request)
  expect(runner.getPendingSubmissionContribution()).toEqual({ kind: 'remote', request: {
    path: ['answer'], validatorId: 'fixture/check', value: 'done', params: { region: 'west' },
  } })
})

test('rejects wrong-typed payloads on optional fields even when isEmpty treats them as empty', () => {
  const schema = form([
    { ...node('nd_01', 'vip'), type: 'core-fields/checkbox' },
    { ...node('nd_02', 'bonus'), type: 'core-fields/number', logic: { value: 'if(vip, 100, 0)' } },
  ], [{ id: 'pg_01', children: ['nd_01', 'nd_02'] }])
  for (const vip of ['forged', 1, { a: 1 }, ['a']]) {
    const forged = createSubmissionFormEngine(engineInput(schema, { initialValues: { vip } })).collectSubmission()
    expect(forged.error).toEqual([{ path: ['vip'], code: 'core.value_invalid', message: 'core.value_invalid' }])
  }
  const validFalse = createSubmissionFormEngine(engineInput(schema, { initialValues: { vip: false } })).collectSubmission()
  expect(validFalse.data).toEqual({ vip: false, bonus: 0 })
})

test('finishes quickly for deeply nested and circular answers', () => {
  const schema = form([node('nd_01', 'name')], [{ id: 'pg_01', children: ['nd_01'] }])
  const circular: Record<string, unknown> = {}
  circular.self = circular
  const nested = (depth: number, wrap: (inner: unknown) => unknown) => {
    let value: unknown = 'x'
    for (let level = 0; level < depth; level += 1) value = wrap(value)
    return value
  }
  const answers = [circular, ...[100, 1_000, 2_000, 3_000, 5_000, 8_000, 20_000].flatMap(depth => [
    nested(depth, inner => [inner]), nested(depth, inner => ({ inner })),
  ])]
  for (const name of answers) {
    const { data } = createSubmissionFormEngine(engineInput(schema, { initialValues: { name } })).collectSubmission()
    expect(data?.name ?? null).toBeNull()
  }
}, 5_000)
