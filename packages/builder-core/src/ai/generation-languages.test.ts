import { emptySchema } from '@wrongform/schema'
import type { FormSchema, Text } from '@wrongform/schema'
import { expect, test } from 'vitest'
import { MAX_DRAFT_OPS } from '../client/draft-protocol.js'
import type { Op } from '../ops/types.js'
import { includeGeneratedLanguages } from './generation-languages.js'

const registry = () => undefined

function draft(title: Text): FormSchema {
  const schema = emptySchema('en')
  return {
    ...schema,
    pages: [{ id: 'pg_01', children: [], title, description: { en: 'Ask a question', fr: 'Poser une question' } }],
    print: { ...schema.print, header: { en: 'Header', es: 'Encabezado' } },
  }
}

test('adds each nonempty page language once and keeps the existing operation order', () => {
  const schema = draft({ en: 'Details', fr: 'Détails', tr: 'Ayrıntılar', de: ' ' })
  const operation = { kind: 'page.set', pageId: 'pg_01', path: ['title', 'en'], value: 'Details' } satisfies Op
  const result = includeGeneratedLanguages(schema, [operation], registry)
  expect(result?.preview.settings).toMatchObject({ defaultLocale: 'en', locales: ['en', 'fr', 'tr'] })
  expect(result?.ops).toEqual([operation, { kind: 'form.locale.add', locale: 'fr' }, { kind: 'form.locale.add', locale: 'tr' }])
  expect(schema.settings.locales).toEqual(['en'])
})

test('uses the existing proposal operation limit when adding languages', () => {
  const operation = { kind: 'form.locale.add', locale: 'en' } satisfies Op
  const ops = Array.from({ length: MAX_DRAFT_OPS }, () => operation)
  expect(includeGeneratedLanguages(draft({ en: 'Details' }), ops, registry)).toBeUndefined()
})

test('returns no completed proposal when a language operation fails structural checks', () => {
  expect(includeGeneratedLanguages(draft({ fr: 'Détails' }), [], registry)).toBeUndefined()
})
