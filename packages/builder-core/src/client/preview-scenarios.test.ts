import { expect, test } from 'vitest'
import { draft, field } from '../ops/fixtures/draft.js'
import { previewScenarioScope, previewScenarios, savePreviewScenario } from './preview-scenarios.js'

function storage() {
  const entries = new Map<string, string>()
  return {
    get length() { return entries.size },
    key(index: number) { return [...entries.keys()][index] ?? null },
    getItem(key: string) { return entries.get(key) ?? null },
    setItem(key: string, value: string) { entries.set(key, value) },
  }
}

function previewForm() {
  const schema = draft()
  schema.nodes.nd_01 = { ...field('nd_01'), key: 'name' }
  schema.nodes.nd_02 = { ...field('nd_02'), kind: 'repeat', key: 'rows', children: ['nd_07', 'nd_08', 'nd_09'] }
  schema.nodes.nd_03 = { ...field('nd_03'), key: 'computed', logic: { value: 'name' } }
  schema.nodes.nd_06 = { ...field('nd_06'), key: 'attachment' }
  schema.nodes.nd_07 = { ...field('nd_07'), key: 'qty' }
  schema.nodes.nd_08 = { ...field('nd_08'), key: 'private_note', sensitive: true }
  schema.nodes.nd_09 = { ...field('nd_09'), kind: 'repeat', key: 'details', children: ['nd_10', 'nd_11'] }
  schema.nodes.nd_10 = { ...field('nd_10'), key: 'label' }
  schema.nodes.nd_11 = { ...field('nd_11'), key: 'private_note', sensitive: true }
  return schema
}

test('stores independent named scenarios and skips malformed or differently scoped entries', () => {
  const browser = storage()
  const schema = previewForm()
  const scoped = previewScenarioScope('tenant', 'person', 'form')
  const otherForm = previewScenarioScope('tenant', 'person', 'other-form')
  const otherUser = previewScenarioScope('tenant', 'other-person', 'form')
  const otherTenant = previewScenarioScope('other-tenant', 'person', 'form')
  const values = { name: 'Deniz', rows: [{ qty: 5 }] }
  expect(savePreviewScenario(browser, scoped, schema, '  Delivery  ', values)).toBe('saved')
  expect(savePreviewScenario(browser, scoped, schema, 'Delivery', { name: 'Different' })).toBe('duplicate')
  expect(savePreviewScenario(browser, scoped, schema, 'Intake', { name: 'Ayla' })).toBe('saved')
  expect(savePreviewScenario(browser, scoped, schema, '', {})).toBe('invalid')
  savePreviewScenario(browser, otherForm, schema, 'Other form', {})
  savePreviewScenario(browser, otherUser, schema, 'Other account', {})
  savePreviewScenario(browser, otherTenant, schema, 'Other organization', {})
  browser.setItem(`${scoped}broken`, 'invalid json')
  expect(previewScenarios(browser, scoped, schema)).toEqual([
    { name: 'Delivery', values }, { name: 'Intake', values: { name: 'Ayla' } },
  ])
  expect(previewScenarios(browser, otherForm, schema)).toEqual([{ name: 'Other form', values: {} }])
})

test('projects new and legacy values through the current schema without rewriting the legacy entry', () => {
  const browser = storage()
  const schema = previewForm()
  const scope = previewScenarioScope('tenant', 'person', 'form')
  const values = {
    name: 'Example',
    computed: 'Derived example',
    attachment: { document: { fileId: 'fixture-file', mime: 'image/png', name: 'sample.png', size: 12 } },
    detached: 'Previous field',
    rows: [
      { qty: 5, private_note: 'Private row', details: [{ label: 'Part A', private_note: 'Private detail' }, { private_note: 'Private only' }] },
      { private_note: 'Another row' },
    ],
  }
  const expected = { name: 'Example', rows: [{ qty: 5, details: [{ label: 'Part A' }, {}] }, {}] }
  const original = JSON.stringify({ name: 'Legacy', values })
  browser.setItem(scope + 'Legacy', original)
  expect(savePreviewScenario(browser, scope, schema, 'New', values)).toBe('saved')
  expect(browser.getItem(scope + 'New')).toBe(JSON.stringify({ name: 'New', values: expected }))
  expect(previewScenarios(browser, scope, schema)).toEqual([
    { name: 'Legacy', values: expected }, { name: 'New', values: expected },
  ])
  expect(browser.getItem(scope + 'Legacy')).toBe(original)
  schema.nodes.nd_01 = { ...field('nd_01'), key: 'name', sensitive: true }
  expect(previewScenarios(browser, scope, schema)[0]?.values).toEqual({ rows: expected.rows })
})
