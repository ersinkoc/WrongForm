import { v } from '@oxog/vld'
import { expect, test } from 'vitest'
import { newBuilderField, newBuilderNode, newBuilderPage, paletteEntries, paletteLabel, parseBuilderField, parseFieldPresets } from './palette.js'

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

test('makes independent empty section nodes with catalog presentation settings', () => {
  const entry = { id: 'core-fields/section', kind: 'section', version: 1, label: { en: 'Section', tr: 'Bölüm' },
    defaultProps: { collapsible: false, border: true } }
  const section = parseBuilderField(entry) ?? expect.unreachable('Expected the section contribution')
  const first = newBuilderNode(section, 'tr')
  const second = newBuilderNode(section, 'en')
  expect(first).toMatchObject({ kind: 'section', children: [], label: { tr: 'Bölüm' }, props: entry.defaultProps })
  expect(first).not.toHaveProperty('key')
  expect(first.id).not.toBe(second.id)
  expect(first.props).not.toBe(second.props)
})

test('creates a repeat with a unique scoped answer key and editable catalog defaults', () => {
  const entry = { id: 'core-fields/repeat', kind: 'repeat', version: 1, label: { en: 'Repeating group', tr: 'Tekrarlanan grup' },
    defaultProps: { min: 0, max: 50, display: 'cards' } }
  const repeat = parseBuilderField(entry) ?? expect.unreachable('Expected the repeat contribution')
  const first = newBuilderNode(repeat, 'tr')
  const second = newBuilderNode(repeat, 'en')
  expect(first).toMatchObject({ kind: 'repeat', key: expect.stringMatching(/^f_repeat_/u), children: [],
    label: { tr: 'Tekrarlanan grup' }, props: entry.defaultProps })
  expect(second).toMatchObject({ kind: 'repeat', key: expect.stringMatching(/^f_repeat_/u), children: [] })
  expect('key' in first && 'key' in second && first.key !== second.key).toBe(true)
})

test('creates a display node without an answer key or child list', () => {
  const heading = parseBuilderField({ id: 'core-display/heading', kind: 'display', version: 1,
    label: { en: 'Heading', tr: 'Başlık' }, defaultProps: { level: 2, text: { en: 'Heading' } } })
    ?? expect.unreachable('Expected the heading contribution')
  const node = newBuilderNode(heading, 'tr')
  expect(node).toMatchObject({ kind: 'display', label: { tr: 'Başlık' }, props: heading.defaultProps })
  expect(node).not.toHaveProperty('key')
  expect(node).not.toHaveProperty('children')
})

test('describes supported catalog options and skips unsupported or unsafe properties', () => {
  const field = parseBuilderField({
    id: 'core-fields/number', version: 1, label: { en: 'Number' }, defaultProps: {},
    propsSchema: { type: 'object', required: ['position', 'protocols'], properties: {
      min: { type: 'number' }, position: { type: 'integer', minimum: 1, maximum: 10 },
      style: { type: 'string', enum: ['decimal', 'grouped'] }, grouped: { type: 'boolean', default: false },
      protocols: { type: 'array', items: { type: 'string', enum: ['https', 'http'] }, default: ['https'] },
      choices: { type: 'array', items: { type: 'object', required: ['value', 'label'], properties: {
        value: { type: 'string' }, label: { type: 'object', additionalProperties: { type: 'string' } },
      } } },
      options: { type: 'array' }, constructor: { type: 'string' },
    } },
  })
  expect(field?.properties).toEqual([
    expect.objectContaining({ name: 'min', kind: 'number', required: false }),
    expect.objectContaining({ name: 'position', kind: 'integer', required: true, minimum: 1, maximum: 10 }),
    expect.objectContaining({ name: 'style', kind: 'enum', options: ['decimal', 'grouped'] }),
    expect.objectContaining({ name: 'grouped', kind: 'boolean', defaultValue: false }),
    expect.objectContaining({ name: 'protocols', kind: 'enumList', required: true, options: ['https', 'http'], defaultValue: ['https'] }),
    expect.objectContaining({ name: 'choices', kind: 'choices', required: false }),
  ])
})

test('lists presets as separate items that create an ordinary field', () => {
  const radio = parseBuilderField({ id: 'core-fields/radio', kind: 'field', version: 1, label: { en: 'Single choice' }, defaultProps: { columns: 1 } })
    ?? expect.unreachable('Expected the choice contribution')
  const presets = parseFieldPresets([
    { name: 'gender', label: { en: 'Gender', tr: 'Cinsiyet' }, help: { en: 'Optional', tr: 'İsteğe bağlı' }, sensitive: true, props: { columns: 2 } },
    { name: 'broken', label: { en: 'Broken' }, props: { columns: 'two' } },
  ], v.strictObject({ columns: v.number() }))
  const [plain, gender, ...others] = paletteEntries([{ ...radio, presets }])
  if (!plain || !gender) return expect.unreachable('Expected both palette items')
  expect(others).toEqual([])
  expect([plain.key, gender.key]).toEqual(['core-fields/radio', 'core-fields/radio:gender'])
  expect(newBuilderNode(plain, 'tr')).not.toHaveProperty('sensitive')
  expect(newBuilderNode(plain, 'tr')).not.toHaveProperty('help')
  expect(newBuilderNode(gender, 'tr')).toMatchObject({ kind: 'field', type: 'core-fields/radio', key: expect.stringMatching(/^f_radio_/u),
    label: { tr: 'Cinsiyet' }, help: { tr: 'İsteğe bağlı' }, sensitive: true, props: { columns: 2 } })
})
