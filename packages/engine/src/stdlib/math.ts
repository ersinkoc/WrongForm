import { boundedList, defineFunction, finiteNumber, isExprList } from './types.js'
import type { ExprCallContext, ExprFunctionDef, ExprValue } from './types.js'

const NUMBER = Object.freeze({ type: 'number' as const })

export function shiftDecimal(value: number, delta: number): number {
  const [mantissa, exponent] = String(value).split('e')
  return Number(`${mantissa}e${Number(exponent ?? 0) + delta}`)
}

export function roundHalfAway(value: number, decimals: number): number | null {
  if (!Number.isFinite(value) || !Number.isSafeInteger(decimals)) return null
  const magnitude = Math.abs(value)
  const shifted = shiftDecimal(magnitude, decimals)
  if (shifted === Infinity && decimals > 0) return value
  const rounded = Math.round(shifted)
  if (rounded === 0) return 0
  const result = shiftDecimal(rounded, -decimals) * Math.sign(value)
  return Number.isFinite(result) ? result : null
}

function unary(name: string, operate: (value: number) => number): ExprFunctionDef {
  return defineFunction(name, { params: [NUMBER], returns: 'number' }, ([input]) => finiteNumber(input) ? operate(input) : null)
}

function extreme(args: readonly ExprValue[], context: ExprCallContext, compare: (a: number, b: number) => number): number | null {
  const list = args.length === 1 && isExprList(args[0]) ? boundedList(args[0], context) ?? [] : args
  let value: number | null = null
  for (const item of list) {
    if (item === null) continue
    if (!finiteNumber(item)) return null
    value = value === null ? item : compare(value, item)
  }
  return value
}

const extremeSignature = {
  params: [{ type: { kind: 'union', types: ['number', { kind: 'list', item: 'number' }] }, optional: true }],
  returns: 'number', variadic: true,
} satisfies ExprFunctionDef['signature']

export const mathFunctions = Object.freeze([
  unary('abs', Math.abs), unary('floor', Math.floor), unary('ceil', Math.ceil),
  defineFunction('round', { params: [NUMBER, { ...NUMBER, optional: true }], returns: 'number' }, ([value, decimals = 0]) => (
    finiteNumber(value) && finiteNumber(decimals) ? roundHalfAway(value, decimals) : null
  )),
  defineFunction('min', extremeSignature, (args, context) => extreme(args, context, Math.min)),
  defineFunction('max', extremeSignature, (args, context) => extreme(args, context, Math.max)),
  defineFunction('clamp', { params: [NUMBER, NUMBER, NUMBER], returns: 'number' }, ([value, low, high]) => (
    finiteNumber(value) && finiteNumber(low) && finiteNumber(high) && low <= high
      ? Math.max(low, Math.min(value, high)) : null
  )),
])
