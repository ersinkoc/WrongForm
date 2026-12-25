import { v } from '@oxog/vld'
import { dataKeySchema, optionSchema, textSchema } from '@wrongform/schema'
import type { Option, Text } from '@wrongform/schema'

const kinds = v.enum(['string', 'number', 'integer', 'boolean'])
const scalar = v.union([v.string(), v.number(), v.boolean()])
const metadata = v.object({
  type: kinds, title: v.string().optional(), description: v.string().optional(),
  default: scalar.optional(), enum: v.array(v.string()).optional(),
  minimum: v.number().optional(), maximum: v.number().optional(), minLength: v.number().int().min(0).optional(),
  maxLength: v.number().int().min(0).optional(),
  'x-wrongform-ui': v.enum(['expression', 'timezone', 'decimal', 'phone-country', 'color', 'address-country', 'calendar-date', 'validation-predicate']).optional(),
})
const objectShape = v.object({ type: v.literal('object'), properties: v.record(v.unknown()), required: v.array(v.string()).optional() })
const arrayMetadata = v.object({
  type: v.literal('array'),
  items: v.object({ type: v.literal('string'), enum: v.array(v.string()).min(1) }),
  title: v.string().optional(), description: v.string().optional(),
  default: v.array(v.string()).optional(),
  minItems: v.number().int().min(0).optional(), maxItems: v.number().int().min(0).optional(),
})
// Members of a shared option. The row editor sets the label and keeps the others as they are.
const optionMembers = new Set(['value', 'label', 'description', 'image', 'alt'])
export const choiceListSchema = v.array(optionSchema)
export const inputRowsSchema = v.array(v.object({ value: v.string(), label: textSchema }).passthrough())
const choiceMetadata = v.object({
  type: v.literal('array'),
  items: v.object({ type: v.literal('object'), required: v.array(v.string()), properties: v.strictObject({
    value: v.object({ type: v.literal('string') }),
    label: v.object({ type: v.literal('object'), additionalProperties: v.object({ type: v.literal('string') }) }),
    description: v.unknown().optional(), image: v.unknown().optional(), alt: v.unknown().optional(),
    pinned: v.unknown().optional(),
  }) }),
  title: v.string().optional(), description: v.string().optional(),
  default: choiceListSchema.optional(), minItems: v.number().int().min(0).optional(),
})
const searchListMetadata = v.object({
  type: v.literal('array'), items: v.object({ type: v.literal('string') }),
  'x-wrongform-ui': v.enum(['currency-list', 'phone-country-list', 'address-country-list']), default: v.array(v.string()).optional(),
})
const stringListMetadata = v.object({
  type: v.literal('array'), 'x-wrongform-ui': v.literal('string-list'),
  title: v.string().optional(), description: v.string().optional(), default: v.array(v.string()).optional(),
})
const inputRowsMetadata = v.object({
  type: v.literal('array'), 'x-wrongform-ui': v.literal('input-rows'), items: v.unknown(), 'x-wrongform-scales': v.boolean().optional(),
  title: v.string().optional(), description: v.string().optional(), default: v.array(v.record(v.unknown())).optional(),
  minItems: v.number().int().min(0).optional(), maxItems: v.number().int().min(0).optional(),
})
const scoreQuestionsMetadata = v.object({
  type: v.literal('array'), 'x-wrongform-ui': v.literal('score-questions'), items: v.unknown(),
  title: v.string().optional(), description: v.string().optional(), maxItems: v.number().int().min(0).optional(),
})
const localizedTextMetadata = v.object({
  type: v.literal('object'), 'x-wrongform-ui': v.literal('localized-text'),
  additionalProperties: v.object({ type: v.literal('string') }),
  title: v.string().optional(), description: v.string().optional(), default: textSchema.optional(),
})

const fieldMappingMetadata = v.object({
  type: v.literal('object'), 'x-wrongform-ui': v.literal('field-mapping'),
  'x-wrongform-fields': v.record(dataKeySchema, textSchema),
  title: v.string().optional(), description: v.string().optional(),
})

const cropRatioMetadata = v.object({
  type: v.literal('object'), 'x-wrongform-ui': v.literal('crop-ratio'),
  properties: v.object({ aspect: v.object({ type: v.literal('number') }) }),
  title: v.string().optional(), description: v.string().optional(),
})
const fileReferenceMetadata = v.object({
  type: v.literal('object'), 'x-wrongform-ui': v.literal('file-reference'),
  properties: v.object({
    fileId: v.object({ type: v.literal('string') }), name: v.object({ type: v.literal('string') }),
    mime: v.object({ type: v.literal('string') }), size: v.object({ type: v.literal('integer') }),
  }),
  title: v.string().optional(), description: v.string().optional(),
})

export const cropRatioSchema = v.strictObject({ aspect: v.number().min(0.1).max(10).optional() })

export interface BuilderProperty {
  readonly name: string
  readonly kind: v.infer<typeof kinds> | 'enum' | 'enumList' | 'choices' | 'localizedText'
    | 'expression' | 'timezone' | 'decimal' | 'currency-list' | 'phone-country' | 'phone-country-list' | 'string-list' | 'crop-ratio' | 'color' | 'address-country' | 'address-country-list' | 'calendar-date' | 'validation-predicate' | 'file-reference' | 'field-mapping' | 'input-rows' | 'score-questions'
  readonly required: boolean
  readonly title?: string
  readonly description?: string
  readonly defaultValue?: v.infer<typeof scalar> | readonly string[] | readonly Option[] | readonly Record<string, unknown>[] | Text
  readonly options?: readonly string[]
  readonly columns?: readonly BuilderProperty[]
  /** The list can be filled with a ready-made answer scale. */
  readonly scales?: boolean
  readonly slots?: readonly { readonly key: string; readonly label: Text }[]
  readonly minimum?: number
  readonly maximum?: number
  readonly minLength?: number
  readonly maxLength?: number
  readonly minItems?: number
  readonly maxItems?: number
}

export function catalogProperties(schema: unknown): readonly BuilderProperty[] {
  const parsed = objectShape.safeParse(schema)
  if (!parsed.success) return []
  const required = new Set(parsed.data.required)
  return Object.entries(parsed.data.properties).flatMap(([name, value]): BuilderProperty[] => {
    if (['__proto__', 'prototype', 'constructor'].includes(name)) return []
    const searchList = searchListMetadata.safeParse(value)
    if (searchList.success) return [{
      name, kind: searchList.data['x-wrongform-ui'], required: required.has(name),
      ...(searchList.data.default !== undefined && { defaultValue: searchList.data.default }),
    }]
    const stringList = stringListMetadata.safeParse(value)
    if (stringList.success) {
      const { title, description, default: defaultValue } = stringList.data
      return [{ name, kind: 'string-list', required: required.has(name),
        ...(title !== undefined && { title }), ...(description !== undefined && { description }),
        ...(defaultValue !== undefined && { defaultValue }),
      }]
    }
    const rows = inputRowsMetadata.safeParse(value)
    if (rows.success) {
      const { items, title, description, default: defaultValue, minItems, maxItems, 'x-wrongform-scales': scales } = rows.data
      return [{ name, kind: 'input-rows', required: required.has(name),
        columns: catalogProperties(items).filter(column => !optionMembers.has(column.name)), ...(scales && { scales }),
        ...(title !== undefined && { title }), ...(description !== undefined && { description }),
        ...(defaultValue !== undefined && { defaultValue }), ...(minItems !== undefined && { minItems }),
        ...(maxItems !== undefined && { maxItems }),
      }]
    }
    const questions = scoreQuestionsMetadata.safeParse(value)
    if (questions.success) {
      const { title, description, maxItems } = questions.data
      return [{ name, kind: 'score-questions', required: required.has(name), ...(title !== undefined && { title }),
        ...(description !== undefined && { description }), ...(maxItems !== undefined && { maxItems }) }]
    }
    const list = arrayMetadata.safeParse(value)
    if (list.success) {
      const { items, title, description, default: defaultValue, minItems, maxItems } = list.data
      return [{ name, kind: 'enumList', required: required.has(name), options: items.enum,
        ...(title !== undefined && { title }), ...(description !== undefined && { description }),
        ...(defaultValue !== undefined && { defaultValue }), ...(minItems !== undefined && { minItems }),
        ...(maxItems !== undefined && { maxItems }),
      }]
    }
    const choices = choiceMetadata.safeParse(value)
    if (choices.success && choices.data.items.required.length === 2
      && choices.data.items.required.includes('value') && choices.data.items.required.includes('label')) {
      const { title, description, default: defaultValue, minItems } = choices.data
      return [{ name, kind: 'choices', required: required.has(name),
        ...(title !== undefined && { title }), ...(description !== undefined && { description }),
        ...(defaultValue !== undefined && { defaultValue }), ...(minItems !== undefined && { minItems }),
      }]
    }
    const crop = cropRatioMetadata.safeParse(value)
    if (crop.success) {
      const { title, description } = crop.data
      return [{ name, kind: 'crop-ratio', required: required.has(name),
        ...(title !== undefined && { title }), ...(description !== undefined && { description }),
      }]
    }
    const file = fileReferenceMetadata.safeParse(value)
    if (file.success) {
      const { title, description } = file.data
      return [{ name, kind: 'file-reference', required: required.has(name),
        ...(title !== undefined && { title }), ...(description !== undefined && { description }),
      }]
    }
    const mapping = fieldMappingMetadata.safeParse(value)
    if (mapping.success) {
      const slots = Object.entries(mapping.data['x-wrongform-fields']).map(([key, label]) => ({ key, label }))
      if (slots.length === 0 || slots.length > 16) return []
      const { title, description } = mapping.data
      return [{ name, kind: 'field-mapping', required: required.has(name), slots,
        ...(title !== undefined && { title }), ...(description !== undefined && { description }),
      }]
    }
    const localized = localizedTextMetadata.safeParse(value)
    if (localized.success) {
      const { title, description, default: defaultValue } = localized.data
      return [{ name, kind: 'localizedText', required: required.has(name),
        ...(title !== undefined && { title }), ...(description !== undefined && { description }),
        ...(defaultValue !== undefined && { defaultValue }),
      }]
    }
    const field = metadata.safeParse(value)
    if (!field.success) return []
    const { type, title, description, default: defaultValue, enum: options, minimum, maximum, minLength, maxLength, 'x-wrongform-ui': control } = field.data
    if (options && (type !== 'string' || !options.length)) return []
    const kind = options ? 'enum' : control && (type === 'string' && control !== 'validation-predicate'
      || type === 'boolean' && control === 'validation-predicate') ? control : type
    return [{ name, kind, required: required.has(name),
      ...(title !== undefined && { title }), ...(description !== undefined && { description }),
      ...(defaultValue !== undefined && { defaultValue }), ...(options && { options }),
      ...(minimum !== undefined && { minimum }), ...(maximum !== undefined && { maximum }),
      ...(minLength !== undefined && { minLength }), ...(maxLength !== undefined && { maxLength }),
    }]
  })
}
