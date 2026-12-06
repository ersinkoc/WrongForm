import { expect, expectTypeOf, test } from 'vitest'
import { fieldPrintValueSchema } from './field-print.js'
import type { FieldPrintTable, FieldPrintValue } from './field-print.js'

test('accepts only plain text or nonempty structured tables from field printers', () => {
  expectTypeOf<FieldPrintValue>().toEqualTypeOf<string | FieldPrintTable>()
  for (const value of ['', '<takvim>', { rows: [{ label: 'Bakım', values: ['Tamam'] }] }]) {
    expect(fieldPrintValueSchema.parse(value)).toEqual(value)
  }
  for (const value of [{ rows: [] }, { html: '<b>Unsafe</b>' }, 1]) {
    expect(fieldPrintValueSchema.safeParse(value).success).toBe(false)
  }
})
