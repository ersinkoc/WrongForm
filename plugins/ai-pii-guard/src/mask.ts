import type { EventData } from '@wrongform/plugin-sdk'

export type SensitivePath = readonly (string | number)[]
export interface PrivacyMask {
  readonly token: string
  readonly value: EventData
}

const marker = /⟦PII_[1-9]\d*⟧/gu
const jsonString = /"(?:[^"\\]|\\.)*"/gu
const pathError = () => new Error('The response privacy paths are invalid')

function isRecord(value: EventData): value is Readonly<Record<string, EventData>> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function valueAt(data: EventData, path: SensitivePath): EventData {
  let value = data
  for (const key of path) {
    const child: EventData | undefined = typeof key === 'number' && Array.isArray(value) ? value[key]
      : typeof key === 'string' && isRecord(value) && Object.hasOwn(value, key) ? value[key] : undefined
    if (child === undefined) throw pathError()
    value = child
  }
  return value
}

function hasValue(value: EventData): boolean {
  if (value === null || value === '') return false
  if (Array.isArray(value)) return value.some(hasValue)
  if (isRecord(value)) return Object.values(value).some(hasValue)
  return true
}

function stringsIn(value: EventData): readonly string[] {
  if (typeof value === 'string') return value.length ? [value] : []
  if (Array.isArray(value)) return value.flatMap(stringsIn)
  if (isRecord(value)) return Object.values(value).flatMap(stringsIn)
  return []
}

function transform(data: EventData, replace: (value: EventData, path: SensitivePath) => EventData | undefined,
  path: SensitivePath = [],
): EventData {
  const replacement = replace(data, path)
  if (replacement !== undefined) return replacement
  if (Array.isArray(data)) return data.map((item, index) => transform(item, replace, [...path, index]))
  if (isRecord(data)) return Object.fromEntries(Object.entries(data).map(([key, value]) => [key, transform(value, replace, [...path, key])]))
  return data
}

function literalPattern(values: ReadonlyMap<string, string>) {
  if (!values.size) return undefined
  const literals = [...values.keys()].sort((a, b) => b.length - a.length)
  return new RegExp(literals.map(value => value.replace(/[.*+?^$()|{}[\]\\]/gu, '\\$&')).join('|'), 'gu')
}

function isSerializedContainer(value: string) {
  const first = value.trimStart()[0]
  if (first !== '{' && first !== '[') return false
  try { JSON.parse(value); return true } catch { return false }
}

export function maskResponseData(data: EventData, sensitive: readonly SensitivePath[]) {
  const reserved = new Set(JSON.stringify(data).match(marker) ?? [])
  const paths = new Map<string, PrivacyMask>()
  const tokens = new Map<string, PrivacyMask>()
  const values = new Map<string, string>()
  const serializedValues = new Map<string, string>()
  let index = 0

  function allocate(value: EventData): PrivacyMask {
    const identity = JSON.stringify(value)
    const existing = tokens.get(identity)
    if (existing) return existing
    let token: string
    do { token = '⟦PII_' + ++index + '⟧' } while (reserved.has(token))
    const entry = { token, value }
    tokens.set(identity, entry)
    return entry
  }

  for (const path of sensitive) {
    if (!path.length) throw pathError()
    const value = valueAt(data, path)
    if (!hasValue(value)) continue
    paths.set(JSON.stringify(path), allocate(value))
    for (const literal of stringsIn(value)) {
      values.set(literal, allocate(literal).token)
      const escaped = JSON.stringify(literal).slice(1, -1)
      const serializedToken = allocate(escaped).token
      serializedValues.set(literal, serializedToken)
      if (escaped !== literal) values.set(escaped, serializedToken)
    }
  }

  const textPattern = literalPattern(values)
  const serializedPattern = values.size === serializedValues.size ? textPattern : literalPattern(serializedValues)
  const used = new Set<string>()

  function replaceLiterals(text: string, pattern: RegExp, replacements: ReadonlyMap<string, string>) {
    return text.replace(pattern, found => {
      const token = replacements.get(found) ?? found
      used.add(token)
      return token
    })
  }

  const masked = transform(data, (value, path) => {
    const direct = paths.get(JSON.stringify(path))
    if (direct) {
      used.add(direct.token)
      return direct.token
    }
    if (typeof value !== 'string' || !textPattern || !serializedPattern) return
    if (!isSerializedContainer(value)) return replaceLiterals(value, textPattern, values)
    return value.replace(jsonString, source => {
      const text = JSON.parse(source) as string
      const replaced = replaceLiterals(text, serializedPattern, serializedValues)
      return text === replaced ? source : JSON.stringify(replaced)
    })
  })
  return { data: masked, masks: [...tokens.values()].filter(entry => used.has(entry.token)) }
}

export function restoreResponseData(data: EventData, masks: readonly PrivacyMask[]): EventData {
  const originals = new Map(masks.map(({ token, value }) => [token, value]))
  return transform(data, value => {
    if (typeof value !== 'string') return
    if (originals.has(value)) return originals.get(value)
    return value.replace(marker, token => {
      const original = originals.get(token)
      return original === undefined ? token : typeof original === 'string' ? original : JSON.stringify(original)
    })
  })
}
