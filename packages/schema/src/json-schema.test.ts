import { v } from '@oxog/vld'
import { expect, test } from 'vitest'
import { normalizeJsonSchema } from './json-schema.js'

test('normalizes generated tuples and rebases references when embedding a schema', () => {
  const closeRange = v.tuple([v.number(), v.number()]).toJSONSchema()
  expect(normalizeJsonSchema({
    properties: {
      range: closeRange,
      open: { type: 'array', items: [{ $ref: '#/$defs/item' }] },
    },
    $defs: { item: { type: 'number' } },
    allOf: [{ contains: { $ref: '#/$defs/item' } }],
  }, ['components', 'A/B'])).toEqual({
    properties: {
      range: { $schema: 'https://json-schema.org/draft/2020-12/schema', type: 'array', minItems: 2, maxItems: 2,
        prefixItems: [{ type: 'number' }, { type: 'number' }], items: false },
      open: { type: 'array', prefixItems: [{ $ref: '#/components/A~1B/$defs/item' }], items: true },
    },
    $defs: { item: { type: 'number' } },
    allOf: [{ contains: { $ref: '#/components/A~1B/$defs/item' } }],
  })
})

test('keeps vld JSON unions recursive at their own pointer and leaves identified resources intact', () => {
  const embedded = { $id: 'https://example.test/embedded', $ref: '#' }
  const normalized = normalizeJsonSchema({
    properties: { 'json/value': v.json().toJSONSchema(), embedded },
    additionalProperties: false,
  }, ['payload'])
  expect(normalized).toMatchObject({ properties: {
    'json/value': { anyOf: expect.arrayContaining([
      { type: 'array', items: { $ref: '#/payload/properties/json~1value' } },
      expect.objectContaining({ type: 'object', additionalProperties: { $ref: '#/payload/properties/json~1value' } }),
    ]) },
    embedded,
  }, additionalProperties: false })
  expect(normalizeJsonSchema(false)).toBe(false)
})
