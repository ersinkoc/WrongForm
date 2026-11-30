import { fileRefSchema } from '@wrongform/schema'
import { boundedList, defineFunction, isExprList } from './types.js'
import type { ExprValue } from './types.js'

const FILE_LIST = Object.freeze({ kind: 'list' as const, item: 'file' as const })
const BYTES_PER_MIB = 1_048_576

function measure(list: readonly ExprValue[], size: boolean): number | null {
  let total = 0
  for (const item of list) {
    if (item === null) continue
    const file = fileRefSchema.safeParse(item)
    if (!file.success) return null
    total += size ? file.data.size : 1
  }
  return size ? total / BYTES_PER_MIB : total
}

export const fileFunctions = Object.freeze([
  defineFunction('fileCount', { params: [{ type: { kind: 'union', types: ['file', FILE_LIST] } }], returns: 'number' }, ([value], context) => (
    measure(isExprList(value) ? boundedList(value, context) ?? [] : [value ?? null], false)
  )),
  defineFunction('totalSizeMb', { params: [{ type: FILE_LIST }], returns: 'number' }, ([value], context) => {
    if (value === null) return 0
    const list = boundedList(value, context)
    return list ? measure(list, true) : null
  }),
])
