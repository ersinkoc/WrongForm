import { expect, test } from 'vitest'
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

test('stores independent named scenarios and skips malformed or differently scoped entries', () => {
  const browser = storage()
  const scoped = previewScenarioScope('tenant', 'person', 'form')
  const otherForm = previewScenarioScope('tenant', 'person', 'other-form')
  const otherUser = previewScenarioScope('tenant', 'other-person', 'form')
  const otherTenant = previewScenarioScope('other-tenant', 'person', 'form')
  const values = { name: 'Deniz', rows: [{ qty: 5 }] }
  expect(savePreviewScenario(browser, scoped, '  Delivery  ', values)).toBe('saved')
  expect(savePreviewScenario(browser, scoped, 'Delivery', { name: 'Different' })).toBe('duplicate')
  expect(savePreviewScenario(browser, scoped, 'Intake', { name: 'Ayla' })).toBe('saved')
  expect(savePreviewScenario(browser, scoped, '', {})).toBe('invalid')
  savePreviewScenario(browser, otherForm, 'Other form', {})
  savePreviewScenario(browser, otherUser, 'Other account', {})
  savePreviewScenario(browser, otherTenant, 'Other organization', {})
  browser.setItem(`${scoped}broken`, 'invalid json')
  expect(previewScenarios(browser, scoped)).toEqual([
    { name: 'Delivery', values }, { name: 'Intake', values: { name: 'Ayla' } },
  ])
  expect(previewScenarios(browser, otherForm)).toEqual([{ name: 'Other form', values: {} }])
})
