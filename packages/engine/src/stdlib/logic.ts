import { addressSchema } from '@wrongform/schema'
import { defineFunction, isExprList, isExprRecord, truthy } from './types.js'
import type { ExprValue } from './types.js'

export function isEmpty(value: ExprValue | undefined): boolean {
  if (value === null || value === undefined || value === '') return true
  if (isExprList(value)) return value.length === 0
  if (!isExprRecord(value)) return false
  if (Object.keys(value).length === 0) return true
  const address = addressSchema.safeParse(value)
  if (!address.success) return false
  const { line1, line2, city, region, postalCode, extra } = address.data
  return ![line1, line2, city, region, postalCode, ...Object.values(extra ?? {})].some(Boolean)
}

export function sameValue(left: ExprValue, right: ExprValue, spend: (steps: number) => boolean = () => true): boolean {
  const pairs: [ExprValue, ExprValue][] = [[left, right]]
  for (let pair = pairs.pop(); pair; pair = pairs.pop()) {
    if (!spend(1)) return false
    const [first, second] = pair
    if (first === second) continue
    if (isExprList(first) && isExprList(second)) {
      if (first.length !== second.length) return false
      if (!spend(first.length)) return false
      for (const [index, item] of first.entries()) pairs.push([item, second[index] ?? null])
      continue
    }
    if (!isExprRecord(first) || !isExprRecord(second)) return false
    const keys = Object.keys(first)
    if (keys.length !== Object.keys(second).length) return false
    if (!spend(keys.length)) return false
    for (const key of keys) {
      if (!Object.hasOwn(second, key)) return false
      pairs.push([first[key] ?? null, second[key] ?? null])
    }
  }
  return true
}

const value = Object.freeze({ type: 'unknown' as const })

export const logicFunctions = Object.freeze([
  defineFunction('if', {
    params: [value, value, value],
    returns: args => {
      const yes = args[1] ?? 'unknown'
      const no = args[2] ?? 'unknown'
      return yes === no ? yes : { kind: 'union', types: [yes, no] }
    },
  }, (args, context) => context.evaluate(truthy(args[0] ?? null) ? 1 : 2), { lazy: [1, 2] }),
  defineFunction('coalesce', { params: [{ ...value, optional: true }], returns: 'unknown', variadic: true }, (args, context) => {
    for (const index of args.keys()) {
      const item = context.evaluate(index)
      if (item !== null) return item
    }
    return null
  }, { lazyRest: 0 }),
  defineFunction('isEmpty', { params: [value], returns: 'boolean' }, ([input]) => isEmpty(input)),
  defineFunction('isFilled', { params: [value], returns: 'boolean' }, ([input]) => !isEmpty(input)),
])
