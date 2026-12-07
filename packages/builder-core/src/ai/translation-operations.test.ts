import { emptySchema, nodeSchema } from '@wrongform/schema'
import type { FormSchema } from '@wrongform/schema'
import { expect, test } from 'vitest'
import type { BuilderField } from '../client/palette.js'
import { planTranslationOperations } from './translation-operations.js'

const node = nodeSchema.parse({
  id: 'nd_A', kind: 'field', type: 'core-fields/select', typeVersion: 1, key: 'city', label: { en: 'City', fr: 'Ville' },
  layout: { span: 12 }, props: { options: [{ value: 'bru', label: { en: 'Brussels' }, image: 'safe-asset' }] },
})
const catalog: readonly BuilderField[] = [{ id: 'core-fields/select', version: 1, label: { en: 'Select' }, defaultProps: {},
  properties: [{ name: 'options', kind: 'choices', required: true }] }]
const base = emptySchema('en')
const schema: FormSchema = { ...base, settings: { ...base.settings, locales: ['en', 'fr', 'tr'] },
  pages: [{ id: 'pg_A', title: { en: 'Address' }, children: [node.id] }], nodes: { [node.id]: node },
  submit: { confirmation: { kind: 'message', title: { en: 'Received' }, body: { en: 'Thank you {{ user }} [details](#status)' },
    showPdfDownload: true, showEditLink: false } },
}
const fieldLabel = '["nodes","nd_A","label"]'
const cityOption = '["nodes","nd_A","props","options",0,"label"]'
const confirmation = '["submit","confirmation","body"]'

test('writes only selected translations, grouping multiple locales per editable value', () => {
  const snapshot = structuredClone(schema)
  const result = planTranslationOperations(schema, catalog, [
    { id: fieldLabel, locale: 'tr', text: 'Şehir' },
    { id: fieldLabel, locale: 'fr', text: 'Commune' },
    { id: cityOption, locale: 'tr', text: 'Brüksel' },
    { id: confirmation, locale: 'tr', text: 'Teşekkürler {{user}} [ayrıntılar](#status)' },
  ])
  expect(result).toMatchObject({ success: true, data: [
    { kind: 'node.set', nodeId: 'nd_A', path: ['label'], value: { en: 'City', fr: 'Commune', tr: 'Şehir' } },
    { kind: 'node.set', nodeId: 'nd_A', path: ['props', 'options'],
      value: [{ value: 'bru', label: { en: 'Brussels', tr: 'Brüksel' }, image: 'safe-asset' }] },
    { kind: 'form.set', path: ['submit', 'confirmation'], value: { kind: 'message', title: { en: 'Received' },
      body: { en: 'Thank you {{ user }} [details](#status)', tr: 'Teşekkürler {{user}} [ayrıntılar](#status)' },
      showPdfDownload: true, showEditLink: false } },
  ] })
  expect(schema).toEqual(snapshot)
  expect(planTranslationOperations(schema, catalog, [{ id: fieldLabel, locale: 'fr', text: 'Ville' }]))
    .toMatchObject({ success: true, data: [] })
})

test('rejects unknown text paths, source language writes, blank values, duplicates, broken tokens and links', () => {
  const selection = { id: fieldLabel, locale: 'tr', text: 'Şehir' }
  const cases = [
    { rows: [{ ...selection, id: '["nodes","nd_A","props","options",0,"value"]' }], code: 'translation.unknown_source' },
    { rows: [{ ...selection, locale: 'en' }], code: 'translation.invalid_locale' },
    { rows: [{ ...selection, locale: 'de' }], code: 'translation.invalid_locale' },
    { rows: [{ ...selection, text: '  ' }], code: 'translation.invalid_text' },
    { rows: [selection, selection], code: 'translation.duplicate' },
    { rows: [{ ...selection, id: confirmation, text: 'Teşekkürler [ayrıntılar](#status)' }], code: 'translation.interpolations_changed' },
    { rows: [{ ...selection, id: confirmation, text: 'Teşekkürler {{ user }} [ayrıntılar](#other)' }], code: 'translation.link_targets_changed' },
  ]
  for (const { rows, code } of cases) expect(planTranslationOperations(schema, catalog, rows))
    .toMatchObject({ success: false, error: { code } })
})

test('applies the draft operation cap after grouping by editable value', () => {
  const ordered = Array.from({ length: 129 }, (_, index) => ({ id: `pg_${index}` as const, title: { en: 'Original' }, children: [] }))
  const draft: FormSchema = { ...schema, pages: ordered, nodes: {}, settings: { ...schema.settings, mode: 'wizard' } }
  const rows = ordered.flatMap((_, index) => ['tr', 'fr'].map(locale => ({
    id: JSON.stringify(['pages', index, 'title']), locale, text: 'Translation',
  })))
  expect(planTranslationOperations(draft, [], rows.slice(0, 256))).toMatchObject({ success: true, data: expect.any(Array) })
  expect(planTranslationOperations(draft, [], rows)).toMatchObject({ success: false, error: { code: 'translation.too_many_operations' } })
})
