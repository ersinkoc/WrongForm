export type PrimitiveExprType =
  | 'null' | 'boolean' | 'number' | 'string' | 'date' | 'datetime' | 'money' | 'file' | 'record' | 'unknown'

export interface ExprListType {
  kind: 'list'
  item: ExprType
}

export interface ExprRecordType {
  kind: 'record'
  fields: Readonly<Record<string, ExprType>>
}

export interface ExprUnionType {
  kind: 'union'
  types: readonly ExprType[]
}

export type ExprType = PrimitiveExprType | ExprListType | ExprRecordType | ExprUnionType

export interface ExprParam {
  type: ExprType
  optional?: boolean
}

export interface ExprFunctionSignature {
  params: readonly ExprParam[]
  returns: ExprType | ((args: readonly ExprType[]) => ExprType)
  variadic?: boolean
  itemArgs?: Readonly<Record<number, number>>
  fieldArgs?: readonly number[]
}

export function unionTypes(types: readonly ExprType[]): ExprType {
  const members = [...new Set(types.flatMap(type => typeof type !== 'string' && type.kind === 'union' ? type.types : [type]))]
  return members.length > 1 ? { kind: 'union', types: members } : members[0] ?? 'unknown'
}

type Compatibility = 'ok' | 'unknown' | 'invalid'

function combine(compatibilities: readonly Compatibility[]): Compatibility {
  if (compatibilities.includes('invalid')) return 'invalid'
  return compatibilities.includes('unknown') ? 'unknown' : 'ok'
}

export function compatible(actual: ExprType, expected: ExprType): Compatibility {
  if (actual === expected || actual === 'null' || expected === 'unknown') return 'ok'
  if (actual === 'unknown') return 'unknown'
  if (typeof actual !== 'string' && actual.kind === 'union') {
    return combine(actual.types.map(item => compatible(item, expected)))
  }
  if (typeof expected !== 'string' && expected.kind === 'union') {
    const candidates = expected.types.map(item => compatible(actual, item))
    if (candidates.includes('ok')) return 'ok'
    return candidates.includes('unknown') ? 'unknown' : 'invalid'
  }
  if (typeof actual === 'string') return 'invalid'
  if (actual.kind === 'record') {
    if (expected === 'record') return 'ok'
    if (typeof expected === 'string' || expected.kind !== 'record') return 'invalid'
    return combine(Object.entries(expected.fields).map(([key, type]) => (
      Object.hasOwn(actual.fields, key) ? compatible(actual.fields[key] ?? 'unknown', type) : 'invalid'
    )))
  }
  return typeof expected !== 'string' && expected.kind === 'list' ? compatible(actual.item, expected.item) : 'invalid'
}

export function typeName(type: ExprType): string {
  if (typeof type === 'string') return type
  if (type.kind === 'union') return type.types.map(typeName).join(' | ')
  if (type.kind === 'list') return `list<${typeName(type.item)}>`
  return 'record'
}

export function listItem(type: ExprType): ExprType | undefined {
  if (typeof type === 'string') return type === 'unknown' || type === 'null' ? type : undefined
  if (type.kind === 'list') return type.item
  if (type.kind === 'union') {
    const items = type.types.map(listItem)
    return items.every(item => item !== undefined) ? unionTypes(items) : undefined
  }
}

export function memberType(type: ExprType, key: string): ExprType | undefined {
  if (typeof type !== 'string') {
    if (type.kind === 'record') return Object.hasOwn(type.fields, key) ? type.fields[key] : undefined
    if (type.kind === 'union') {
      const members = type.types.map(item => memberType(item, key))
      return members.every(item => item !== undefined) ? unionTypes(members) : undefined
    }
    return
  }
  if (type === 'unknown' || type === 'record' || type === 'null') return type === 'record' ? 'unknown' : type
  if (type === 'money') {
    if (key === 'currency') return 'string'
    if (key === 'amountMinor') return 'number'
  }
  if (type === 'file') {
    if (key === 'size') return 'number'
    if (key === 'fileId' || key === 'name' || key === 'mime') return 'string'
  }
}
