import type { FormSchema, Issue, Locale, Text } from '../types.js'
import { checkKey, inspectForest } from './forest.js'
import { forEachFormText } from './form-text.js'

function checkLocalizedText(schema: FormSchema, issues: Issue[]): void {
  const { defaultLocale } = schema.settings
  const translations = new Set<Locale>(schema.settings.locales)
  translations.delete(defaultLocale)

  function text(value: Text, path: Issue['path']): void {
    if (!Object.hasOwn(value, defaultLocale) || value[defaultLocale] === undefined) {
      issues.push({ code: 'text.missing_default', severity: 'error', path: [...path, defaultLocale] })
    }
    for (const locale of translations) {
      if (!Object.hasOwn(value, locale) || value[locale] === undefined) {
        issues.push({ code: 'text.missing_translation', severity: 'warning', path: [...path, locale] })
      }
    }
  }

  forEachFormText(schema, text)
}

export function checkStructural(schema: FormSchema): Issue[] {
  const issues: Issue[] = []
  const invalid = (path: Issue['path']) => issues.push({ code: 'schema.invalid', severity: 'error', path })
  const locales = new Set(schema.settings.locales)
  if (!locales.has(schema.settings.defaultLocale) || locales.size !== schema.settings.locales.length) invalid(['settings', 'locales'])
  if (schema.pages.length === 0 || (schema.settings.mode === 'single' && schema.pages.length !== 1)) invalid(['pages'])
  const pageIds = new Set(schema.pages.map(page => page.id))
  const seenPages = new Set<string>()
  for (const [pageIndex, page] of schema.pages.entries()) {
    if (seenPages.has(page.id)) invalid(['pages', pageIndex, 'id'])
    seenPages.add(page.id)
    page.next?.forEach(({ goto }, index) => {
      if (goto !== '$submit' && !pageIds.has(goto)) invalid(['pages', pageIndex, 'next', index, 'goto'])
    })
  }
  const variableKeys = new Set<string>()
  schema.variables.forEach(({ name }, index) => checkKey(name, variableKeys, ['variables', index, 'name'], issues))
  const roots = schema.pages.flatMap((page, pageIndex) => page.children.map((id, index) => ({
    id, path: ['pages', pageIndex, 'children', index],
  })))
  for (const issue of inspectForest(roots, schema.nodes).issues) issues.push(issue)
  checkLocalizedText(schema, issues)
  return issues
}
