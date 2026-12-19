import { expect, test } from 'vitest'
import { maskResponseData, restoreResponseData } from './mask.js'

test('masks repeated and nested field values without reusing a token already in the response data', () => {
  const data = {
    contact: 'private@example.test',
    section: { rows: [{ id: 713, notes: 'Contact private@example.test' }, { id: null, notes: '⟦PII_1⟧' }] },
    empty: '',
  }
  const masked = maskResponseData(data, [['contact'], ['section', 'rows', 0, 'id'], ['section', 'rows', 1, 'id'], ['empty']])
  expect(masked.data).toEqual({
    contact: '⟦PII_2⟧',
    section: { rows: [{ id: '⟦PII_3⟧', notes: 'Contact ⟦PII_2⟧' }, { id: null, notes: '⟦PII_1⟧' }] },
    empty: '',
  })
  expect(JSON.stringify(masked.data)).not.toContain('private@example.test')
  expect(restoreResponseData(masked.data, masked.masks)).toEqual(data)
  expect(restoreResponseData({ recordId: '⟦PII_3⟧', text: 'Contact ⟦PII_2⟧ and ⟦PII_8⟧' }, masked.masks)).toEqual({
    recordId: 713, text: 'Contact private@example.test and ⟦PII_8⟧',
  })
})

test('restores a full object and replaces matching text elsewhere in the data', () => {
  const data = { location: { street: 'Example Road (West)' }, memo: 'Address is Example Road (West).' }
  const masked = maskResponseData(data, [['location']])
  expect(masked.data).toEqual({ location: '⟦PII_1⟧', memo: 'Address is ⟦PII_2⟧.' })
  expect(restoreResponseData(masked.data, masked.masks)).toEqual(data)
  const alone = maskResponseData({ location: data.location }, [['location']])
  expect(alone.masks).toEqual([{ token: '⟦PII_1⟧', value: data.location }])
})

test('masks JSON-escaped copies and restores their exact spelling', () => {
  const location = 'Room "North"\\Archive\nLevel [2]'
  const data = {
    location,
    memo: 'Location: ' + location,
    context: JSON.stringify({ documentText: 'Location: ' + location }),
    unrelated: 'Room North, archive level 2',
  }
  const { data: masked, masks } = maskResponseData(data, [['location']])
  expect(masked).toEqual({ location: '⟦PII_1⟧', memo: 'Location: ⟦PII_1⟧',
    context: JSON.stringify({ documentText: 'Location: ⟦PII_2⟧' }), unrelated: data.unrelated })
  expect(restoreResponseData(masked, masks)).toEqual(data)
})

test('preserves JSON delimiters when the marked answer is a quote', () => {
  const data = { symbol: '"', context: JSON.stringify({ label: 'One "quoted" term' }) }
  const masked = maskResponseData(data, [['symbol']])
  const expected = JSON.stringify({ label: 'One ⟦PII_2⟧quoted⟦PII_2⟧ term' })
  expect(masked.data).toEqual({ symbol: '⟦PII_1⟧', context: expected })
  expect(restoreResponseData(masked.data, masked.masks)).toEqual(data)
})

test('rejects invalid and inherited paths instead of proceeding with an incomplete mask', () => {
  expect(() => maskResponseData({ rows: [{}] }, [['rows', 2, 'id']])).toThrow('The response privacy paths are invalid')
  expect(() => maskResponseData({ rows: [{}] }, [['toString']])).toThrow('The response privacy paths are invalid')
  expect(() => maskResponseData({ rows: [{}] }, [[]])).toThrow('The response privacy paths are invalid')
})
