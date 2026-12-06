import { expect, test } from 'vitest'
import { settingsText } from './settings-controls.js'
import { insertVariable, printVariables } from './variables.js'

test('adds a WFX placeholder at the selection and returns the following cursor position', () => {
  expect(insertVariable('Başvuru KODU alındı.', '$submission.number', { start: 8, end: 12 })).toEqual({
    text: 'Başvuru {{ $submission.number }} alındı.', caret: 32,
  })
  expect(insertVariable('Talep ', 'title')).toEqual({ text: 'Talep {{ title }}', caret: 17 })
})

test('qualifies row fields and offers page counters only in page bands', () => {
  const fields = [{ value: 'item_name', label: 'Malzeme adı' }]
  const content = printVariables(fields, true, false, settingsText.tr).map(option => option.value)
  const band = printVariables(fields, false, true, settingsText.tr).map(option => option.value)
  expect(content).toContain('$item.item_name')
  expect(content).toContain('$submission.number')
  expect(content).not.toContain('$page')
  expect(band).toContain('item_name')
  expect(band.slice(-2)).toEqual(['$page', '$pages'])
})
