import { expect, test } from 'vitest'
import { newBuilderField, newBuilderPage, paletteLabel, parseBuilderField } from './palette.js'

test('makes independent form nodes from tenant catalog defaults and uses the form language', () => {
  const entry = { id: 'core-fields/text', version: 1, label: { en: 'Short text', tr: 'Kısa metin' }, defaultProps: { inputMode: 'text' } }
  const field = parseBuilderField(entry) ?? expect.unreachable('Expected a valid field entry')
  expect(parseBuilderField({ ...entry, id: 'invalid' })).toBeUndefined()
  const first = newBuilderField(field, 'tr')
  const second = newBuilderField(field, 'es')
  expect(first).toMatchObject({ label: { tr: 'Kısa metin' }, type: entry.id, typeVersion: 1, props: entry.defaultProps })
  expect(second.label).toEqual({ es: 'Short text' })
  expect(first.key).not.toBe(second.key)
  expect(first.id).not.toBe(second.id)
  expect(first.props).not.toBe(field.defaultProps)
  expect(paletteLabel({ fi: 'Teksti' }, 'tr')).toBe('Teksti')
  expect(paletteLabel({}, 'tr')).toBe('')
})

test('makes independent empty pages for the draft', () => {
  const first = newBuilderPage()
  const second = newBuilderPage()
  expect(first).toMatchObject({ id: expect.stringMatching(/^pg_/u), children: [] })
  expect(second.id).not.toBe(first.id)
  expect(second.children).not.toBe(first.children)
})
