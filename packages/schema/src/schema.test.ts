import type { v } from '@oxog/vld'
import { expect, expectTypeOf, test } from 'vitest'
import { exampleSchema } from './fixtures/example.js'
import {
  addressSchema, blockFragmentSchema, choicePropsSchema, emptySchema, fileRefSchema,
  formSchema, formValuesSchema, localeDirection, localeSchema, migrateSchema, moneySchema, nodeIdSchema, nodeSchema, pageSchema,
  repeatPropsSchema, valueSchema,
} from './index.js'
import type { BlockFragment, FormSchema, Node, Page, Value } from './index.js'

test('schema types come from the published vld validators', () => {
  expectTypeOf<FormSchema>().toEqualTypeOf<v.infer<typeof formSchema>>()
  expectTypeOf<Node>().toEqualTypeOf<v.infer<typeof nodeSchema>>()
  expectTypeOf<Page>().toEqualTypeOf<v.infer<typeof pageSchema>>()
  expectTypeOf<BlockFragment>().toEqualTypeOf<v.infer<typeof blockFragmentSchema>>()
  expectTypeOf<Value>().toEqualTypeOf<v.infer<typeof valueSchema>>()
})

test('the complete §14 example parses and migration preserves its version and data', () => {
  expect(formSchema.safeParse(exampleSchema)).toMatchObject({ success: true })
  const result = migrateSchema(exampleSchema)
  expect(result.success).toBe(true)
  expect(result.data).toEqual(exampleSchema)
})

test.each([null, [], {}, { ...exampleSchema, schemaVersion: 0 }, { ...exampleSchema, schemaVersion: 2 }, { ...exampleSchema, pages: [] }])(
  'migration reports unsupported and invalid input as a result (%#)', raw => {
    const result = migrateSchema(raw)
    if (result.success) throw new Error('Expected a schema error')
    expect(result.error.length).toBeGreaterThan(0)
    expect(result.error.every(issue => issue.code === 'schema.invalid' && issue.severity === 'error')).toBe(true)
  },
)

test('emptySchema creates publishable independent schemas with default settings', () => {
  const first = emptySchema('en')
  const second = emptySchema('tr')
  expect(formSchema.safeParse(first).success).toBe(true)
  expect(first.pages).toHaveLength(1)
  expect(first.settings).toMatchObject({ defaultLocale: 'en', locales: ['en'], saveAndResume: { ttlDays: 30 } })
  expect(first.settings.statuses.map(status => status.key)).toEqual(['new', 'in_review', 'closed'])
  expect(first.print).toMatchObject({ paper: 'A4', marginsMm: { top: 15, left: 15 } })
  expect(first.pages[0]?.id).not.toBe(second.pages[0]?.id)
})

test('money requires a signed safe minor-unit integer and describes both bounds', () => {
  for (const amountMinor of [Number.MIN_SAFE_INTEGER, 0, Number.MAX_SAFE_INTEGER]) {
    const value = { amountMinor, currency: 'TRY' }
    expect(moneySchema.parse(value)).toEqual(value)
  }
  for (const amountMinor of [Number.MIN_SAFE_INTEGER - 1, Number.MAX_SAFE_INTEGER + 1, 4.1]) {
    expect(moneySchema.safeParse({ amountMinor, currency: 'TRY' }).success).toBe(false)
  }
  expect(moneySchema.toJSONSchema()).toMatchObject({
    properties: { amountMinor: { type: 'integer', minimum: Number.MIN_SAFE_INTEGER, maximum: Number.MAX_SAFE_INTEGER } },
  })
})

test('contribution schemas support value objects, repeat limits and choice sources', () => {
  expect(moneySchema.safeParse({ amountMinor: 400, currency: 'TRY' }).success).toBe(true)
  expect(moneySchema.safeParse({ amountMinor: 4.1, currency: 'TRY' }).success).toBe(false)
  expect(addressSchema.safeParse({ line1: '1 Main St', city: 'London', country: 'GB' }).success).toBe(true)
  const file = { fileId: 'fil_01', name: 'a.pdf', size: 7, mime: 'application/pdf' }
  expect(fileRefSchema.safeParse(file).success).toBe(true)
  expect(formValuesSchema.safeParse({ children: [{ age: 7, attachments: [file] }], preferred: ['one'] }).success).toBe(true)
  expect(valueSchema.safeParse([null]).success).toBe(false)
  expect(repeatPropsSchema.safeParse({ min: 2, max: 1, display: 'table' }).success).toBe(false)
  expect(repeatPropsSchema.safeParse({ min: 1, max: 10, display: 'cards' }).success).toBe(true)
  expect(repeatPropsSchema.parse({})).toEqual({ min: 0, max: 50, display: 'cards' })
  expect(repeatPropsSchema.safeParse({ min: 0, max: 501 }).success).toBe(false)
  expect(choicePropsSchema.safeParse({
    optionsSource: { kind: 'dataset', datasetKey: 'cities', valueColumn: 'id', labelColumn: 'name' },
  }).success).toBe(true)
})

test('language tags and schema identifier constraints accept standardized without normalizing input', () => {
  for (const locale of ['tr', 'de-AT', 'ar', 'zh-Hant-TW', 'x-private', 'i-default']) {
    expect(localeSchema.safeParse(locale)).toMatchObject({ success: true, data: locale })
  }
  expect(localeSchema.safeParse('en_US').success).toBe(false)
  expect(nodeIdSchema.safeParse('pg_01').success).toBe(false)
  expect(nodeIdSchema.toJSONSchema()).toMatchObject({ type: 'string', pattern: '^nd_[0-9A-HJKMNP-TV-Z]{1,26}$' })
})


test('derives paragraph direction from the language script and supports private tags', () => {
  expect(['ar', 'he', 'az-Arab', 'fa-AF'].map(localeDirection)).toEqual(['rtl', 'rtl', 'rtl', 'rtl'])
  expect(['tr', 'ar-Latn', 'x-private', 'i-default'].map(localeDirection)).toEqual(['ltr', 'ltr', 'ltr', 'ltr'])
})
