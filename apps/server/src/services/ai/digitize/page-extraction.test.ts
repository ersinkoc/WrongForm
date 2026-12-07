import { expect, test } from 'vitest'
import { mergePageExtractions, pageExtractionSchema } from './page-extraction.js'

const table = { label: 'Expenses', inferredType: 'table', tableColumns: ['Item', 'Amount'], bbox: { x: 0.1, y: 0.6, w: 0.8, h: 0.4 } } as const
const field = { label: 'Name', inferredType: 'text', bbox: { x: 0, y: 0, w: 0.7, h: 0.1 }, boxes: 14 } as const
const nextTable = { ...table, label: '  Expenses  ', bbox: { x: 0.1, y: 0, w: 0.8, h: 0.3 } }
const signature = { label: 'Signature', inferredType: 'signature' } as const

function page(items: readonly unknown[], title?: string, sectionTitle?: string) {
  return pageExtractionSchema.parse({ ...(title && { title }), sections: [{ ...(sectionTitle && { title: sectionTitle }), items }] })
}

test('validates page geometry and bounded types without changing text values', () => {
  expect(page([table, field], ' Expense form ', ' Details ')).toMatchObject({ title: 'Expense form', sections: [{ title: 'Details', items: [table, field] }] })
  for (const invalid of [
    { ...field, inferredType: 'unsupported' }, { ...field, boxes: 0 }, { ...field, boxes: 2.5 },
    { ...field, bbox: { x: 0.9, y: 0.1, w: 0.3, h: 0.2 } }, { ...field, bbox: { x: 0, y: 0.8, w: 0.1, h: 0.3 } },
    { ...field, bbox: { x: 0, y: 0, w: 0, h: 0.1 } }, { ...field, bbox: { x: -0.1, y: 0, w: 0.2, h: 0.1 } },
    { ...field, tableColumns: ['Item'] }, { ...table, tableColumns: ['  '] },
  ]) expect(() => page([invalid])).toThrow()
})

test('merges adjacent table fragments and preserves geometry for each physical page', () => {
  const source = [page([field, table], 'Application', 'Expenses'), page([nextTable, signature], undefined, 'Expenses')]
  const snapshot = structuredClone(source)
  const merged = mergePageExtractions(source)
  expect(merged).toEqual({ title: 'Application', sections: [{ title: 'Expenses', items: [
    { label: 'Name', inferredType: 'text', boxes: 14, origins: [{ page: 1, bbox: field.bbox }] },
    { label: 'Expenses', inferredType: 'table', tableColumns: ['Item', 'Amount'], origins: [{ page: 1, bbox: table.bbox }, { page: 2, bbox: nextTable.bbox }] },
    { label: 'Signature', inferredType: 'signature', origins: [{ page: 2 }] },
  ] }] })
  expect(source).toEqual(snapshot)
})

test('keeps tables separate when the columns, sections or physical page adjacency differ', () => {
  const source = page([table], undefined, 'First section')
  const section = page([table], undefined, 'Second section')
  const columns = page([{ ...table, tableColumns: ['Amount', 'Item'] }])
  const unknownColumns = page([{ ...table, tableColumns: [] }])
  const empty = pageExtractionSchema.parse({ sections: [] })
  for (const pages of [[source, section], [source, columns], [source, unknownColumns], [source, empty, source], [source, page([field, table])]]) {
    expect(mergePageExtractions(pages).sections.flatMap(section => section.items).filter(item => item.inferredType === 'table')).toHaveLength(2)
  }
  expect(mergePageExtractions([])).toEqual({ sections: [] })
})
