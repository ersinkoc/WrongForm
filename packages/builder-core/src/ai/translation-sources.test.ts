import { emptySchema, nodeSchema } from '@wrongform/schema'
import type { FormSchema, Node } from '@wrongform/schema'
import { expect, test } from 'vitest'
import type { BuilderField } from '../client/palette.js'
import { collectTranslationSources } from './translation-sources.js'

const field = nodeSchema.parse({
  id: 'nd_A', kind: 'field', type: 'core-fields/select', typeVersion: 1, key: 'city',
  label: { en: 'City', tr: 'Şehir' }, help: { en: '   ', tr: 'Yardım' }, placeholder: { en: 'Choose a city' }, layout: { span: 12 },
  validations: [{ id: 'core-validators/check', message: { en: 'Pick a city' }, when: 'country == "BE"' }],
  props: {
    options: [{ value: 'bru', label: { en: 'Brussels', tr: 'Brüksel' }, description: { en: 'Capital city' }, image: 'asset-token' }],
    notice: { en: 'Read [the instructions](#instructions)' },
    invalidNotice: { en: 15 },
    ignored: { en: 'An arbitrary record' },
    optionsFilter: 'country == "BE"',
  },
  print: { label: { en: 'City of residence' } },
})

const catalog: readonly BuilderField[] = [{
  id: 'core-fields/select', version: 1, label: { en: 'Select' }, defaultProps: {}, properties: [
    { name: 'options', kind: 'choices', required: true },
    { name: 'notice', kind: 'localizedText', required: false },
    { name: 'invalidNotice', kind: 'localizedText', required: false },
  ],
}]

function form(nodes: readonly Node[] = [field]): FormSchema {
  const base = emptySchema('en')
  return {
    ...base,
    pages: [{ id: 'pg_A', title: { en: 'Address' }, description: { en: 'Where you live' }, children: nodes.map(node => node.id) }],
    nodes: Object.fromEntries(nodes.map(node => [node.id, node])),
    settings: { ...base.settings, locales: ['en', 'tr'], limits: { ...base.settings.limits, closedMessage: { en: 'Closed' } },
      statuses: [{ key: 'new', label: { en: 'New' }, color: 'green', final: false }] },
    print: { ...base.print, footer: { en: 'Page {{ page }}' } },
    submit: { buttonLabel: { en: 'Send' }, confirmation: { kind: 'message', title: { en: 'Received' }, body: { en: 'Thank you' },
      showPdfDownload: false, showEditLink: false }, rules: [{ when: 'false', confirmation: { kind: 'redirect', url: '"https://example.test/"' } },
      { when: 'city == "bru"', confirmation: { kind: 'message', title: { en: 'Brussels office' }, body: { en: 'We will be in touch' },
        showPdfDownload: false, showEditLink: false } }] },
  }
}

test('collects the description of an option picture', () => {
  const pictured = { ...field, props: { options: [{ value: 'sea', label: { en: 'Sea' }, image: 'fil_1', alt: { en: 'Waves', tr: 'Dalgalar' } }] } }
  expect(collectTranslationSources(form([pictured]), catalog)).toContainEqual({
    id: '["nodes","nd_A","props","options",0,"alt"]', path: ['nodes', 'nd_A', 'props', 'options', 0, 'alt'], source: 'Waves', translations: { tr: 'Dalgalar' },
  })
})

test('collects only explicit localizable text with stable paths and existing translations', () => {
  const schema = form()
  const entries = collectTranslationSources(schema, catalog)
  expect(entries.map(entry => entry.source).toSorted()).toEqual([
    'Address', 'Brussels', 'Brussels office', 'Capital city', 'Choose a city', 'City', 'City of residence', 'Closed', 'New',
    'Page {{ page }}', 'Pick a city', 'Read [the instructions](#instructions)', 'Received', 'Send', 'Thank you', 'We will be in touch',
    'Where you live',
  ])
  expect(entries.find(entry => entry.source === 'Brussels')).toEqual({
    id: '["nodes","nd_A","props","options",0,"label"]', path: ['nodes', 'nd_A', 'props', 'options', 0, 'label'],
    source: 'Brussels', translations: { tr: 'Brüksel' },
  })
  expect(entries.find(entry => entry.source === 'City')?.translations).toEqual({ tr: 'Şehir' })
  expect(collectTranslationSources(structuredClone(schema), catalog)).toEqual(entries)
  expect(new Set(entries.map(entry => entry.id)).size).toBe(entries.length)
})

test('ignores inactive catalog types, different versions and dynamic options without changing normal form text', () => {
  expect(collectTranslationSources(form(), []).some(entry => entry.path.includes('props'))).toBe(false)
  const upgraded = catalog.map(definition => ({ ...definition, version: 2 }))
  expect(collectTranslationSources(form(), upgraded).some(entry => entry.path.includes('props'))).toBe(false)
  const dynamic: Node = { ...field, props: { ...field.props, optionsSource: { kind: 'dataset' } } }
  const sources = collectTranslationSources(form([dynamic]), catalog)
  expect(sources.some(entry => entry.source === 'Brussels')).toBe(false)
  expect(sources.some(entry => entry.source === 'City')).toBe(true)
  expect(sources.some(entry => entry.source.includes('#instructions'))).toBe(true)
})

test('collects the labels of input rows', () => {
  const rows = nodeSchema.parse({ ...field, id: 'nd_B', type: 'core-fields/multiple-number', props: { rows: [{ value: 'a', label: { en: 'Apples' }, note: { en: 'Why?' }, min: 1 }] } })
  const sources = collectTranslationSources(form([rows]), [{ id: 'core-fields/multiple-number', version: 1,
    properties: [{ name: 'rows', kind: 'input-rows', required: true, columns: [{ name: 'note', kind: 'localizedText', required: false }] }] }])
  expect(sources).toContainEqual(expect.objectContaining({ path: ['nodes', 'nd_B', 'props', 'rows', 0, 'note'], source: 'Why?' }))
  expect(sources).toContainEqual({ id: '["nodes","nd_B","props","rows",0,"label"]', path: ['nodes', 'nd_B', 'props', 'rows', 0, 'label'],
    source: 'Apples', translations: {} })
})
