import { v } from '@oxog/vld'

const kinds = v.enum(['string', 'number', 'integer', 'boolean'])
const scalar = v.union([v.string(), v.number(), v.boolean()])
const metadata = v.object({
  type: kinds, title: v.string().optional(), description: v.string().optional(),
  default: scalar.optional(), enum: v.array(v.string()).optional(),
  minimum: v.number().optional(), maximum: v.number().optional(), minLength: v.number().int().min(0).optional(),
  maxLength: v.number().int().min(0).optional(),
})
const objectShape = v.object({ type: v.literal('object'), properties: v.record(v.unknown()), required: v.array(v.string()).optional() })
const arrayMetadata = v.object({
  type: v.literal('array'),
  items: v.object({ type: v.literal('string'), enum: v.array(v.string()).min(1) }),
  title: v.string().optional(), description: v.string().optional(),
  default: v.array(v.string()).optional(),
  minItems: v.number().int().min(0).optional(), maxItems: v.number().int().min(0).optional(),
})

export interface BuilderProperty {
  readonly name: string
  readonly kind: v.infer<typeof kinds> | 'enum' | 'enumList'
  readonly required: boolean
  readonly title?: string
  readonly description?: string
  readonly defaultValue?: v.infer<typeof scalar> | readonly string[]
  readonly options?: readonly string[]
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
    const list = arrayMetadata.safeParse(value)
    if (list.success) {
      const { items, title, description, default: defaultValue, minItems, maxItems } = list.data
      return [{ name, kind: 'enumList', required: required.has(name), options: items.enum,
        ...(title !== undefined && { title }), ...(description !== undefined && { description }),
        ...(defaultValue !== undefined && { defaultValue }), ...(minItems !== undefined && { minItems }),
        ...(maxItems !== undefined && { maxItems }),
      }]
    }
    const field = metadata.safeParse(value)
    if (!field.success) return []
    const { type, title, description, default: defaultValue, enum: options, minimum, maximum, minLength, maxLength } = field.data
    if (options && (type !== 'string' || !options.length)) return []
    return [{ name, kind: options ? 'enum' : type, required: required.has(name),
      ...(title !== undefined && { title }), ...(description !== undefined && { description }),
      ...(defaultValue !== undefined && { defaultValue }), ...(options && { options }),
      ...(minimum !== undefined && { minimum }), ...(maximum !== undefined && { maximum }),
      ...(minLength !== undefined && { minLength }), ...(maxLength !== undefined && { maxLength }),
    }]
  })
}
