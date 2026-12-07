import { v } from '@oxog/vld'
import { createRegistryCatalog } from '@wrongform/kernel'
import { expect, test } from 'vitest'
import { prepareDigitizeForm } from './field-plan.js'
import { mergePageExtractions } from './page-extraction.js'

function catalog() {
  const registries = createRegistryCatalog(() => new Set())
  const field = (name: string, type: string, version: number, country?: string) => ({
    name, version, kind: 'field', propsSchema: v.strictObject({}), defaultProps: {},
    ai: { digitize: { type, ...(country && { country }) } },
  })
  registries.fields.registerForReload('fixture-forms', field('text', 'text', 1))
  registries.fields.registerForReload('fixture-forms', field('select', 'select', 2))
  registries.fields.registerForReload('fixture-tr', field('id', 'id-number', 1, 'TR'))
  registries.fields.registerForReload('fixture-ee', field('id', 'id-number', 2, 'EE'))
  registries.fields.registerForReload('disabled', field('id', 'id-number', 4, 'EE'))
  registries.fields.registerForReload('disabled', field('money', 'money', 3))
  const repeat = {
    name: 'repeat', kind: 'repeat', version: 3, propsSchema: v.strictObject({ display: v.enum(['cards', 'table']) }),
    defaultProps: { display: 'cards' }, ai: { digitize: { type: 'table' } },
  }
  registries.fields.registerForReload('fixture-forms', repeat)
  registries.fields.registerForReload('fixture-forms', field('not-a-repeat', 'table', 4))
  return registries
}

test('resolves enabled regional types and preserves document origins and table headings', () => {
  const registries = catalog()
  const enabled = new Set(['fixture-forms', 'fixture-ee', 'fixture-tr'])
  const bbox = { x: 0.1, y: 0.2, w: 0.3, h: 0.4 }
  const extraction = mergePageExtractions([
    { title: 'Source request', sections: [{ items: [
      { label: 'Identity', inferredType: 'id-number', bbox, boxes: 11 },
      { label: 'Decision', inferredType: 'select', options: ['Approve', 'Revisit'] },
      { label: 'Items', inferredType: 'table', tableColumns: ['Item', 'Count'], bbox },
    ] }] },
    { sections: [{ items: [{ label: 'Items', inferredType: 'table', tableColumns: ['Item', 'Count'], bbox }] }] },
  ])
  const result = prepareDigitizeForm(extraction, registries, enabled, 'et-EE')
  expect(result.title).toBe('Source request')
  expect(result.sections[0]?.items).toMatchObject([
    { sourceId: '1:1', target: { type: 'fixture-ee/id', version: 2 }, sensitive: true, boxes: 11, origins: [{ page: 1, bbox }] },
    { sourceId: '1:2', target: { type: 'fixture-forms/select', version: 2 }, options: ['Approve', 'Revisit'] },
    { sourceId: '1:3', target: { type: 'fixture-forms/repeat', version: 3 }, repeatDisplay: 'table',
      tableColumns: ['Item', 'Count'], origins: [{ page: 1, bbox }, { page: 2, bbox }] },
  ])
})

test('asks for review when a regional type, choice list, or table cannot be resolved', () => {
  const registries = catalog()
  const enabled = new Set(['fixture-forms', 'fixture-ee', 'fixture-tr'])
  const extraction = mergePageExtractions([{ sections: [{ items: [
    { label: 'Identity', inferredType: 'id-number' },
    { label: 'Decision', inferredType: 'select' },
    { label: 'Total', inferredType: 'money' },
    { label: 'Items', inferredType: 'table' },
  ] }] }])
  const result = prepareDigitizeForm(extraction, registries, enabled, 'en')
  const fallback = { type: 'fixture-forms/text', version: 1 }
  const items = result.sections[0]?.items
  expect(items).toMatchObject([
    { target: fallback, issue: 'ambiguous-type', sensitive: true },
    { target: fallback, issue: 'missing-options' },
    { target: fallback, issue: 'unavailable-type' },
    { issue: 'missing-table-columns' },
  ])
  expect(items?.[3]).not.toHaveProperty('target')
  expect(prepareDigitizeForm(extraction, registries, new Set(['fixture-ee']), 'en').sections[0]?.items[0])
    .toMatchObject({ target: { type: 'fixture-ee/id', version: 2 } })
})
