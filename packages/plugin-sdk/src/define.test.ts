import { v } from '@oxog/vld'
import { evaluateExpression, parseExpression } from '@wrongform/engine'
import { expect, expectTypeOf, test } from 'vitest'
import {
  defineBlock, defineDataSource, defineFieldType, defineFunction, defineRemoteValidator, defineRuntime, defineServer, defineValidator,
} from './index.js'
import type { FieldRendererProps } from './index.js'

const amount = defineFieldType({
  name: 'amount', version: 1, kind: 'field', category: 'basic', icon: 'number', label: { en: 'Amount' },
  propsSchema: v.strictObject({ min: v.number() }), defaultProps: { min: 0 },
  valueSchema: props => v.number().min(props.min),
  exprType: 'number',
  validate(value, props, scope) {
    expectTypeOf(value).toEqualTypeOf<number>()
    expectTypeOf(props.min).toEqualTypeOf<number>()
    return value < props.min ? [{ code: 'amount.minimum', message: { [scope.locale]: 'Invalid amount' } }] : []
  },
  ai: { description: 'A numeric amount' },
})

test('shares vld contribution types across SDK environments', () => {
  const validator = defineValidator({
    name: 'is-minimum', paramsSchema: v.strictObject({ minimum: v.number() }), appliesTo: ['number'],
    validate(value, { minimum }) {
      expectTypeOf(minimum).toEqualTypeOf<number>()
      return typeof value === 'number' && value >= minimum ? null : { code: 'fixture.minimum', message: 'Below minimum' }
    },
    messageKey: 'is-minimum', ai: { description: 'Checks a numeric minimum' },
  })
  const dataSource = defineDataSource({
    name: 'empty', paramsSchema: v.strictObject({ filter: v.string() }), cacheTtlSeconds: 30,
    async fetch(params, context) { expectTypeOf(params.filter).toBeString(); expectTypeOf(context.signal).toEqualTypeOf<AbortSignal>(); return [] },
  })
  const remote = defineRemoteValidator({
    name: 'status', paramsSchema: v.strictObject({ allowed: v.boolean() }), timeoutMs: 2000, cacheTtlSeconds: 10,
    async run(params) { return { valid: params.allowed } },
  })
  const block = defineBlock({
    name: 'blank', label: { en: 'Blank' }, category: 'general', fragment: { rootIds: [], nodes: {} },
    ai: { description: 'A blank block' },
  })
  const server = defineServer(ctx => {
    ctx.fields.register(amount)
    ctx.validators.register(validator)
    ctx.dataSources.register(dataSource)
    ctx.remoteValidators.register(remote)
    ctx.blocks.register(block)
  })
  const runtime = defineRuntime(ctx => {
    ctx.fields.register(amount)
    ctx.validators.register(validator)
    ctx.fields.registerRenderer('amount', (props: FieldRendererProps<{ min: number }, number>) => props.value)
  })
  expect(amount.valueSchema?.({ min: 10 }).safeParse(9).success).toBe(false)
  expect(typeof server).toBe('function')
  expect(typeof runtime).toBe('function')
})

test('runs an SDK-defined expression function through the engine', () => {
  const upper = defineFunction({
    name: 'upper', signature: { params: [{ type: 'string' }], returns: 'string' },
    impl: ([arg]) => typeof arg === 'string' ? arg.toUpperCase() : null,
  })
  const expression = parseExpression("demo.upper('fixture')")
  if (!expression.success) expect.unreachable('Expected an expression')
  expect(evaluateExpression(expression.data, {
    values: {}, context: {}, locale: 'en', functions: new Map([['demo.upper', upper]]),
  })).toEqual({ value: 'FIXTURE', diagnostics: [] })
})

test('requires a value schema and schema-compatible defaults for field definitions at typecheck', () => {
  const minimal = {
    name: 'bad', version: 1, kind: 'field', category: 'basic', icon: 'text', label: { en: 'Fixture' },
    exprType: 'number', ai: { description: 'Fixture' }, propsSchema: v.strictObject({ min: v.number() }),
  } as const
  // @ts-expect-error Fields require a value schema.
  defineFieldType({ ...minimal, defaultProps: { min: 0 } })
  // @ts-expect-error min is numeric.
  defineFieldType({ ...minimal, defaultProps: { min: 'bad' }, valueSchema: () => v.number() })
  // @ts-expect-error Validator parameters come from paramsSchema.
  defineValidator({ name: 'bad', paramsSchema: v.string(), appliesTo: 'any', validate: (value, params: number) => { void value; void params; return null },
    messageKey: 'fixture', ai: { description: 'Fixture' } })
})
