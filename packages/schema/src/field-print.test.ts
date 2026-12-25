import { expect, expectTypeOf, test } from 'vitest'
import { fieldPrintValueSchema } from './field-print.js'
import type { FieldPrintChecklist, FieldPrintTable, FieldPrintValue } from './field-print.js'

test('accepts plain text, nonempty structured tables and nonempty checklists from field printers', () => {
  expectTypeOf<FieldPrintValue>().toEqualTypeOf<string | FieldPrintTable | FieldPrintChecklist>()
  for (const value of ['', '<takvim>', { rows: [{ label: 'Bakım', values: ['Tamam'] }] },
    { columns: ['Ocak', 'Şubat'], rows: [{ label: 'Bakım', values: ['1', ''] }] }, { items: [{ label: 'Bakım', checked: false }] }]) {
    expect(fieldPrintValueSchema.parse(value)).toEqual(value)
  }
  for (const value of [{ rows: [] }, { columns: ['Ocak'], rows: [{ label: 'Bakım', values: [] }] }, { items: [] }, { items: [{ label: 'Bakım', checked: 'false' }] }, { html: '<b>Unsafe</b>' }, 1]) {
    expect(fieldPrintValueSchema.safeParse(value).success).toBe(false)
  }
})
