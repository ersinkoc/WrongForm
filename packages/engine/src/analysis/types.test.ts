import { expect, test } from 'vitest'
import { compatible, listItem, memberType, typeName, unionTypes } from './types.js'
import type { ExprType } from './types.js'

const numbers: ExprType = { kind: 'list', item: 'number' }
const unknownList: ExprType = { kind: 'list', item: 'unknown' }
const row: ExprType = { kind: 'record', fields: { city: 'string', population: 'number' } }
const city: ExprType = { kind: 'record', fields: { city: 'string' } }

test('assignability handles nullable scalars, list items, record members and union alternatives', () => {
  expect(compatible('null', 'date')).toBe('ok')
  expect(compatible('unknown', 'date')).toBe('unknown')
  expect(compatible(numbers, unknownList)).toBe('ok')
  expect(compatible(unknownList, numbers)).toBe('unknown')
  expect(compatible(numbers, 'record')).toBe('invalid')
  expect(compatible(row, city)).toBe('ok')
  expect(compatible(city, row)).toBe('invalid')
  expect(compatible(row, 'record')).toBe('ok')
  expect(compatible(row, numbers)).toBe('invalid')
  expect(compatible('number', unionTypes(['string', 'number']))).toBe('ok')
  expect(compatible(unionTypes(['string', 'unknown']), 'string')).toBe('unknown')
  expect(compatible(unionTypes(['string', 'null']), 'string')).toBe('ok')
  expect(compatible(unionTypes(['string', 'number']), 'string')).toBe('invalid')
  expect(compatible('boolean', unionTypes(['number', 'string']))).toBe('invalid')
})

test('projects structured and nullable types without inheriting object properties', () => {
  expect(listItem(numbers)).toBe('number')
  expect(listItem(unionTypes([numbers, 'null']))).toEqual(unionTypes(['number', 'null']))
  expect(listItem(unionTypes([numbers, 'string']))).toBeUndefined()
  expect(listItem(city)).toBeUndefined()
  expect(memberType(city, 'city')).toBe('string')
  expect(memberType(city, 'constructor')).toBeUndefined()
  expect(memberType(unionTypes([city, 'null']), 'city')).toEqual(unionTypes(['string', 'null']))
  expect(memberType(unionTypes([numbers, city]), 'city')).toBeUndefined()
  expect(memberType('file', 'size')).toBe('number')
  expect(memberType('file', 'mime')).toBe('string')
  expect(memberType('file', 'city')).toBeUndefined()
  expect(typeName(unionTypes([numbers, city, 'null']))).toBe('list<number> | record | null')
})

test('empty unions and already combined types are normalized', () => {
  expect(unionTypes([])).toBe('unknown')
  expect(unionTypes(['number', 'number'])).toBe('number')
  expect(unionTypes(['number', unionTypes(['number', 'null'])])).toEqual(unionTypes(['number', 'null']))
})
