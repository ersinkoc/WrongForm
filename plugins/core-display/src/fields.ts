import { v } from '@oxog/vld'
import { defineFieldType, textSchema } from '@wrongform/plugin-sdk/client'
import type { FormContributionRegistries } from '@wrongform/plugin-sdk/client'

const headingProps = v.strictObject({
  level: v.number().int().min(1).max(4).default(2),
  text: textSchema.meta({ 'x-wrongform-ui': 'localized-text' }),
})

export type HeadingProps = v.infer<typeof headingProps>

const heading = defineFieldType<HeadingProps, never>({
  name: 'heading', kind: 'display', version: 1, category: 'display', icon: 'text',
  label: { en: 'Heading', tr: 'Başlık' }, propsSchema: headingProps,
  defaultProps: { level: 2, text: { en: 'Section title', tr: 'Bölüm başlığı' } },
  exprType: 'record', ai: { description: 'A visible heading with localizable plain text and a semantic level from 1 to 4.' },
})

const divider = defineFieldType<Record<string, never>, never>({
  name: 'divider', kind: 'display', version: 1, category: 'display', icon: 'text',
  label: { en: 'Divider', tr: 'Ayırıcı' }, propsSchema: v.strictObject({}), defaultProps: {},
  exprType: 'record', ai: { description: 'A horizontal rule between content or groups of fields.' },
})

export function registerDisplayFields({ fields }: Pick<FormContributionRegistries, 'fields'>) {
  fields.register(heading)
  fields.register(divider)
}
