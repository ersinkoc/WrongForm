import { v } from '@oxog/vld'
import type { FieldTypeDef } from '@wrongform/plugin-sdk/client'

export const characterLimit = v.number().int().positive().max(2_147_483_647)
const valueSchema = v.string()

export const textValue = {
  valueSchema: () => valueSchema,
  isEmpty: (value: unknown) => value === null || typeof value === 'string' && value.trim().length === 0,
  validate(value: string, { maxLength }: { readonly maxLength?: number | undefined }) {
    if (maxLength === undefined || value.length <= maxLength) return []
    return [{
      code: 'core-fields.text_too_long',
      message: { en: `Use at most ${maxLength} characters.`, tr: `En fazla ${maxLength} karakter kullan.` },
    }]
  },
  export: {
    columns: node => [{ suffix: '', label: node.label ?? { en: node.key } }],
    cells: value => [value ?? null],
  },
} satisfies Pick<FieldTypeDef<{ readonly maxLength?: number | undefined }, string>, 'valueSchema' | 'isEmpty' | 'validate' | 'export'>
