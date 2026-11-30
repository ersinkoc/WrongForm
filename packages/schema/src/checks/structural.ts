import type { Confirmation, FormSchema, Issue, Locale, Text } from '../types.js'
import { checkKey, inspectForest } from './forest.js'

function checkLocalizedText(schema: FormSchema, issues: Issue[]): void {
  const { defaultLocale } = schema.settings
  const translations = new Set<Locale>(schema.settings.locales)
  translations.delete(defaultLocale)

  function text(value: Text | undefined, path: Issue['path']): void {
    if (!value) return
    if (!Object.hasOwn(value, defaultLocale) || value[defaultLocale] === undefined) {
      issues.push({ code: 'text.missing_default', severity: 'error', path: [...path, defaultLocale] })
    }
    for (const locale of translations) {
      if (!Object.hasOwn(value, locale) || value[locale] === undefined) {
        issues.push({ code: 'text.missing_translation', severity: 'warning', path: [...path, locale] })
      }
    }
  }

  function confirmation(value: Confirmation, path: Issue['path']): void {
    if (value.kind === 'message') {
      text(value.title, [...path, 'title'])
      text(value.body, [...path, 'body'])
    }
  }

  for (const [index, page] of schema.pages.entries()) {
    text(page.title, ['pages', index, 'title'])
    text(page.description, ['pages', index, 'description'])
  }
  for (const [id, node] of Object.entries(schema.nodes)) {
    text(node.label, ['nodes', id, 'label'])
    text(node.description, ['nodes', id, 'description'])
    text(node.help, ['nodes', id, 'help'])
    text(node.print?.label, ['nodes', id, 'print', 'label'])
    if (node.kind === 'field') {
      text(node.placeholder, ['nodes', id, 'placeholder'])
      node.validations?.forEach((validation, index) => text(validation.message, ['nodes', id, 'validations', index, 'message']))
    }
  }
  schema.settings.statuses.forEach((status, index) => text(status.label, ['settings', 'statuses', index, 'label']))
  text(schema.settings.limits.closedMessage, ['settings', 'limits', 'closedMessage'])
  text(schema.print.header, ['print', 'header'])
  text(schema.print.footer, ['print', 'footer'])
  text(schema.submit.buttonLabel, ['submit', 'buttonLabel'])
  confirmation(schema.submit.confirmation, ['submit', 'confirmation'])
  schema.submit.rules?.forEach((rule, index) => confirmation(rule.confirmation, ['submit', 'rules', index, 'confirmation']))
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
