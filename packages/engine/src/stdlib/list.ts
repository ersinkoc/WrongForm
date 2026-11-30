import type { ExprFunctionSignature, ExprParam, ExprType } from '../analysis/types.js'
import { listItem } from '../analysis/types.js'
import { sameValue } from './logic.js'
import { boundedList, defineFunction, finiteNumber, isExprRecord } from './types.js'
import type { ExprCallContext, ExprFunctionDef, ExprValue } from './types.js'

const LIST = Object.freeze({ kind: 'list' as const, item: 'unknown' as const })
const PREDICATE = Object.freeze({ type: 'boolean' as const })
const MAPPED_VALUE = Object.freeze({ type: 'unknown' as const })

interface ListOptions {
  params?: readonly ExprParam[]
  scoped?: boolean
}

function listFunction(
  name: string,
  returns: ExprFunctionSignature['returns'],
  run: (list: readonly ExprValue[], args: readonly ExprValue[], context: ExprCallContext) => ExprValue,
  options: ListOptions = {},
): ExprFunctionDef {
  return defineFunction(name, {
    params: [{ type: LIST }, ...options.params ?? []],
    returns,
    ...(options.scoped && { itemArgs: { 1: 0 } }),
  }, (args, context) => {
    const list = boundedList(args[0], context)
    return list ? run(list, args, context) : null
  }, options.scoped ? { lazy: [1] } : {})
}

function aggregate(list: readonly ExprValue[], args: readonly ExprValue[], context: ExprCallContext, average: boolean): number | null {
  let total = 0
  let count = 0
  for (const [index, item] of list.entries()) {
    const value = args.length > 1 ? context.evaluate(1, { item, index }) : item
    if (value === null) continue
    if (!finiteNumber(value)) return null
    total += value
    count++
  }
  if (!Number.isFinite(total)) return null
  return average ? count === 0 ? null : total / count : total
}

const optionalMapping = { params: [{ ...MAPPED_VALUE, optional: true }], scoped: true }
const predicate = { params: [PREDICATE], scoped: true }
const itemType = (args: readonly ExprType[]): ExprType => listItem(args[0] ?? 'unknown') ?? 'unknown'
const listType = (args: readonly ExprType[]): ExprType => args[0] ?? LIST

export const listFunctions = Object.freeze([
  listFunction('sum', 'number', (list, args, context) => aggregate(list, args, context, false), optionalMapping),
  listFunction('avg', 'number', (list, args, context) => aggregate(list, args, context, true), optionalMapping),
  listFunction('count', 'number', (list, args, context) => {
    if (args.length === 1) return list.length
    return list.filter((item, index) => context.evaluate(1, { item, index }) === true).length
  }, { params: [{ ...PREDICATE, optional: true }], scoped: true }),
  listFunction('filter', listType, (list, _, context) =>
    list.filter((item, index) => context.evaluate(1, { item, index }) === true), predicate),
  listFunction('map', args => ({ kind: 'list', item: args[1] ?? 'unknown' }),
    (list, _, context) => list.map((item, index) => context.evaluate(1, { item, index })),
    { params: [MAPPED_VALUE], scoped: true }),
  listFunction('any', 'boolean', (list, _, context) =>
    list.some((item, index) => context.evaluate(1, { item, index }) === true), predicate),
  listFunction('all', 'boolean', (list, _, context) =>
    list.every((item, index) => context.evaluate(1, { item, index }) === true), predicate),
  listFunction('pluck', LIST, (list, [, key]) => (
    typeof key === 'string' ? list.map(item => isExprRecord(item) && Object.hasOwn(item, key) ? item[key] ?? null : null) : null
  ), { params: [{ type: 'string' }] }),
  listFunction('includes', 'boolean', (list, [, needle = null], context) =>
    list.some(item => sameValue(item, needle, context.spend)), { params: [MAPPED_VALUE] }),
  listFunction('unique', listType, (list, _, context) => {
    const unique: ExprValue[] = []
    for (const item of list) {
      if (context.spend && !context.spend(1)) return null
      if (!unique.some(previous => sameValue(previous, item, context.spend))) unique.push(item)
    }
    return unique
  }),
  listFunction('first', itemType, list => list[0] ?? null),
  listFunction('last', itemType, list => list.at(-1) ?? null),
  listFunction('at', itemType, (list, [, index]) => (
    finiteNumber(index) && Number.isSafeInteger(index) ? list.at(index) ?? null : null
  ), { params: [{ type: 'number' }] }),
  defineFunction('len', { params: [{ type: { kind: 'union', types: ['string', LIST] } }], returns: 'number' },
    ([input], context) => typeof input === 'string' ? input.length : boundedList(input, context)?.length ?? null),
])
