import { v } from '@oxog/vld'
import { defineFieldType } from '@wrongform/plugin-sdk/client'
import { textValue } from './text-value.js'

const statusLabel = v.string().trim().min(1).max(200).exactOptional()
const propsSchema = v.strictObject({ onLabel: statusLabel, offLabel: statusLabel })
const booleanValue = v.boolean()

export type ToggleProps = v.infer<typeof propsSchema>

export const toggleField = defineFieldType<ToggleProps, boolean>({
  name: 'toggle', version: 1, kind: 'field', category: 'choice', icon: 'toggle',
  label: { en: 'Switch', tr: 'Aç/kapat' }, propsSchema, defaultProps: {},
  exprType: 'boolean', valueSchema: () => booleanValue,
  isEmpty: value => value === null,
  export: { columns: textValue.export.columns, cells: value => [value ?? null] },
  ai: { description: 'An on or off answer stored as a boolean.', propsHint: 'Optional onLabel and offLabel describe the selected state.' },
})
