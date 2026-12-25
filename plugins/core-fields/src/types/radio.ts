import { v } from '@oxog/vld'
import { defineFieldType } from '@wrongform/plugin-sdk/client'
import { choiceSourceProps, choiceValue, choiceVariant, defaultChoices, staticOptions } from './choice.js'

const propsSchema = v.strictObject({
  ...choiceSourceProps,
  options: staticOptions,
  columns: v.number().int().min(1).max(4).default(1),
  variant: choiceVariant,
})

export type RadioProps = v.infer<typeof propsSchema>

export const radioField = defineFieldType<RadioProps, string>({
  ...choiceValue,
  name: 'radio', version: 1, kind: 'field', category: 'choice', icon: 'text',
  label: { en: 'Single choice', tr: 'Tek seçim' }, propsSchema, defaultProps: { options: defaultChoices, columns: 1, variant: 'default' },
  exprType: 'string',
  ai: { digitize: { type: 'radio' }, description: 'One answer from a visible list of static choices.', propsHint: 'Give each option a stable value and a label in the form language.' },
})
