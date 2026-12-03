import { expect, test } from 'vitest'
import { parseDatasetRows } from './import-rows.js'
import type { DatasetImportDefinition } from './import-rows.js'

const definition = {
  rowKeyColumn: 'code',
  columns: [
    { key: 'code', label: 'Code', type: 'string' },
    { key: 'location', label: 'Location', type: 'string' },
    { key: 'count', label: 'Count', type: 'number' },
    { key: 'enabled', label: 'Enabled', type: 'boolean' },
    { key: 'opened', label: 'Opened', type: 'date' },
  ],
} satisfies DatasetImportDefinition

test('reads CSV headers by key and preserves quoted commas, quotes and line breaks', () => {
  const csv = '\ufefflocation,code,opened,enabled,count\r\n"Paris, ""Nord""\r\nAnnexe",par,2024-02-29,TRUE,21.5\r\nRoma,rom,,,\n'
  expect([...parseDatasetRows(csv, 'csv', definition)]).toEqual([
    { rowKey: 'par', data: { code: 'par', location: 'Paris, "Nord"\r\nAnnexe', count: 21.5, enabled: true, opened: '2024-02-29' } },
    { rowKey: 'rom', data: { code: 'rom', location: 'Roma', count: null, enabled: null, opened: null } },
  ])
})

test('normalizes missing JSON cells and refuses mismatched types, columns and date values', () => {
  expect([...parseDatasetRows('[{"code":"par","count":1,"enabled":false}]', 'json', definition)]).toEqual([
    { rowKey: 'par', data: { code: 'par', location: null, count: 1, enabled: false, opened: null } },
  ])
  const samples = [
    { code: 'par', count: '1' },
    { code: 'par', extra: 'unexpected' },
    { code: 'par', opened: '2025-02-29' },
    { count: 1 },
  ]
  for (const sample of samples) {
    expect(() => [...parseDatasetRows(JSON.stringify([sample]), 'json', definition)]).toThrow()
  }
})

test('rejects duplicate keys and malformed CSV with a row or header location', () => {
  const header = 'code,location,count,enabled,opened\n'
  expect(() => [...parseDatasetRows(header + 'a,A,2,true,\na,B,2,true,', 'csv', definition)]).toThrow(expect.objectContaining({
    details: { issues: [expect.objectContaining({ path: ['rows', 3, 'code'] })] },
  }))
  expect(() => [...parseDatasetRows(header + 'a,"unterminated', 'csv', definition)]).toThrow()
  expect(() => [...parseDatasetRows(header + 'a,A,2,true', 'csv', definition)]).toThrow()
  expect(() => [...parseDatasetRows('code,code,location,count,enabled,opened\n', 'csv', definition)]).toThrow()
  expect(() => [...parseDatasetRows(header + ',A,2,true,', 'csv', definition)]).toThrow()
})

test('enforces the row limit before processing an oversized JSON import', () => {
  const oversized = '[' + '{} ,'.repeat(100_000) + '{}]'
  expect(() => [...parseDatasetRows(oversized, 'json', definition)]).toThrow(expect.objectContaining({
    details: { issues: [expect.objectContaining({ path: ['rows', 100_001] })] },
  }))
})
