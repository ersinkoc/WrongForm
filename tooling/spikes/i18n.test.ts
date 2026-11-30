import { createI18n, icuPlugin } from '@oxog/i18n'
import { expect, test } from 'vitest'

const transform = icuPlugin.transform

test('i18n resolves locale fallback and switches existing message names', () => {
  const i18n = createI18n({
    locale: 'tr',
    fallbackLocale: 'en',
    messages: { tr: { title: 'Form' }, en: { title: 'Form setup', details: 'Details' } },
  })
  expect(i18n.t('title')).toBe('Form')
  expect(i18n.t('details')).toBe('Details')
  i18n.setLocale('en')
  expect(i18n.t('title')).toBe('Form setup')
})

test('icuPlugin handles simple count and gender messages', () => {
  const messages = '{count, plural, =0 {None} one {One item} other {# items}}'
  const roles = '{gender, select, female {She} other {They}}'
  expect(transform).toBeTypeOf('function')
  expect(transform?.('items', messages, { count: 0 }, 'en')).toBe('None')
  expect(transform?.('items', messages, { count: 1 }, 'en')).toBe('One item')
  expect(transform?.('items', messages, { count: 3 }, 'en')).toBe('3 items')
  expect(transform?.('role', roles, { gender: 'female' }, 'en')).toBe('She')
  expect(transform?.('role', roles, { gender: 'unspecified' }, 'en')).toBe('They')
})

test('ICU selects by named arguments and locale-specific plural categories', () => {
  const select = '{role, select, owner {Owner} other {Member}}'
  const plural = '{files, plural, one {# plik} few {# pliki} other {# plików}}'
  expect(transform?.('access', select, { role: 'owner' }, 'en')).toBe('Owner')
  expect(transform?.('files', plural, { files: 2 }, 'pl')).toBe('2 pliki')
  expect(transform?.('pages', '{pages, plural, two {Two} other {Other}}', { pages: 2 }, 'ar')).toBe('Two')
})

test('nested ICU choices use the fallback catalog language and preserve legacy interpolation', () => {
  const fileMessage = '{role, select, owner {{total, plural, few {Wrong} other {# files}}} other {Hidden}} for {{name}}'
  const i18n = createI18n({ locale: 'pl', fallbackLocale: 'en', messages: { pl: {}, en: { files: fileMessage } }, plugins: [icuPlugin] })
  expect(i18n.t('files', { role: 'owner', total: 3, name: 'Ada' })).toBe('3 files for Ada')
})
