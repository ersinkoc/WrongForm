import type { v } from '@oxog/vld'
import { defineFieldType, repeatPropsSchema } from '@wrongform/plugin-sdk/client'

export const repeatField = defineFieldType<v.infer<typeof repeatPropsSchema>, never>({
  name: 'repeat', version: 1, kind: 'repeat', category: 'structure', icon: 'layers',
  label: { en: 'Repeating group', tr: 'Tekrarlanan grup' }, propsSchema: repeatPropsSchema,
  defaultProps: { min: 0, max: 50, display: 'cards' }, exprType: 'record',
  ai: { digitize: { type: 'table' }, description: 'A list of rows that share the same fields. Each row contributes an object to the group answer.',
    propsHint: 'Choose cards or table, set row limits, and optionally derive the row count from a numerical WFX expression.' },
})
