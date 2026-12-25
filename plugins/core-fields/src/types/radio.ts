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
  presets: [{
    name: 'gender', label: { en: 'Gender', tr: 'Cinsiyet' }, sensitive: true,
    help: { en: 'Optional. Say here why you ask and how the answer is used.', tr: 'İsteğe bağlı. Neden sorduğunuzu ve yanıtın nasıl kullanılacağını burada açıklayın.' },
    props: { columns: 1, variant: 'default', options: [
      { value: 'woman', label: { en: 'Woman', tr: 'Kadın' } },
      { value: 'man', label: { en: 'Man', tr: 'Erkek' } },
      { value: 'another', label: { en: 'Another gender', tr: 'Başka bir cinsiyet' } },
      { value: 'undisclosed', label: { en: 'Prefer not to say', tr: 'Belirtmek istemiyorum' } },
    ] },
  }],
  exprType: 'string',
  ai: { digitize: { type: 'radio' }, description: 'One answer from a visible list of static choices.', propsHint: 'Give each option a stable value and a label in the form language.' },
})
