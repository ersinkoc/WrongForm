import { v } from '@oxog/vld'
import { defineFieldType } from '@wrongform/plugin-sdk/client'
import { numericValue } from './numeric-value.js'

const propsSchema = v.strictObject({
  max: v.number().int().min(3).max(10).default(5),
  icon: v.enum(['star', 'heart', 'number']).default('star'),
})

export type RatingProps = v.infer<typeof propsSchema>

export const ratingField = defineFieldType<RatingProps, number>({
  ...numericValue,
  name: 'rating', version: 1, kind: 'field', category: 'choice', icon: 'star',
  label: { en: 'Rating', tr: 'Derecelendirme' }, propsSchema, defaultProps: { max: 5, icon: 'star' },
  valueSchema: ({ max }) => v.number().int().min(1).max(max),
  ai: { description: 'A discrete rating such as 1 to 5 stars.', propsHint: 'Choose a maximum from 3 to 10 and a star, heart, or number icon.' },
})
