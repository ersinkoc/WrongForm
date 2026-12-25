import { choiceSourceSchema, forEachFormText, textSchema } from '@wrongform/schema'
import type { FormSchema, Text } from '@wrongform/schema'
import { choiceListSchema, inputRowsSchema } from '../client/catalog-properties.js'
import type { BuilderField } from '../client/palette.js'

export interface TranslationSource {
  readonly id: string
  readonly path: readonly (string | number)[]
  readonly source: string
  readonly translations: Text
}

type TranslationField = Pick<BuilderField, 'id' | 'version' | 'properties'>

export function collectTranslationSources(schema: FormSchema, catalog: readonly TranslationField[]): TranslationSource[] {
  const { defaultLocale, locales } = schema.settings
  const targets = locales.filter(locale => locale !== defaultLocale)
  const sources: TranslationSource[] = []

  function add(text: Text, path: TranslationSource['path']): void {
    const source = text[defaultLocale]
    if (!source?.trim()) return
    const translations: Text = {}
    for (const locale of targets) {
      const current = text[locale]
      if (current !== undefined) translations[locale] = current
    }
    sources.push({ id: JSON.stringify(path), path, source, translations })
  }

  forEachFormText(schema, add)
  const fields = new Map(catalog.map(field => [`${field.id}@${field.version}`, field]))
  for (const node of Object.values(schema.nodes)) {
    const field = fields.get(`${node.type}@${node.typeVersion}`)
    for (const property of field?.properties ?? []) {
      const value = node.props[property.name]
      const path = ['nodes', node.id, 'props', property.name]
      if (property.kind === 'localizedText') {
        const text = textSchema.safeParse(value)
        if (text.success) add(text.data, path)
      } else if (property.kind === 'input-rows') {
        const texts = (property.columns ?? []).filter(column => column.kind === 'localizedText').map(column => column.name)
        for (const [index, row] of (inputRowsSchema.safeParse(value).data ?? []).entries()) {
          for (const name of ['label', ...texts]) {
            const text = textSchema.safeParse(name === 'label' ? row.label : (row as Readonly<Record<string, unknown>>)[name])
            if (text.success) add(text.data, [...path, index, name])
          }
        }
      } else if (property.kind === 'choices') {
        const source = property.name === 'options' ? node.props.optionsSource : undefined
        if (source !== undefined && choiceSourceSchema.safeParse(source).data?.kind !== 'static') continue
        const options = choiceListSchema.safeParse(value)
        if (!options.success) continue
        for (const [index, option] of options.data.entries()) {
          add(option.label, [...path, index, 'label'])
          if (option.description) add(option.description, [...path, index, 'description'])
          if (option.alt) add(option.alt, [...path, index, 'alt'])
        }
      }
    }
  }
  return sources.sort((left, right) => {
    if (left.id === right.id) return 0
    return left.id < right.id ? -1 : 1
  })
}
