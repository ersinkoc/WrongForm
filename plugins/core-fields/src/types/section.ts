import type { v } from '@oxog/vld'
import { defineFieldType, sectionPropsSchema } from '@wrongform/plugin-sdk/client'

export const sectionField = defineFieldType<v.infer<typeof sectionPropsSchema>, never>({
  name: 'section', version: 1, kind: 'section', category: 'structure', icon: 'layers',
  label: { en: 'Section', tr: 'Bölüm' }, propsSchema: sectionPropsSchema, defaultProps: { collapsible: false, border: true },
  exprType: 'record', ai: { description: 'A labeled group of fields that keeps their answer keys in the surrounding scope.' },
})
