import { v } from '@oxog/vld'
import { defineFieldType, fileRefSchema } from '@wrongform/plugin-sdk/client'
import type { FileRef } from '@wrongform/plugin-sdk/client'
import { fileLimit } from './file.js'

export const imageFormats = ['image/png', 'image/jpeg', 'image/webp']
const propsSchema = v.strictObject({
  maxFiles: v.number().int().positive().default(1),
  maxSizeMb: v.number().positive().default(10),
  maxDimension: v.number().int().min(1).max(8192).default(2048),
  crop: v.strictObject({ aspect: v.number().min(0.1).max(10).optional() }).meta({ 'x-wrongform-ui': 'crop-ratio' }).optional(),
})
export type ImageProps = v.infer<typeof propsSchema>
export const imageField = defineFieldType<ImageProps, FileRef[]>({
  name: 'image', version: 1, kind: 'field', category: 'media', icon: 'file',
  label: { en: 'Image', tr: 'Görsel' }, propsSchema, defaultProps: propsSchema.parse({}),
  exprType: { kind: 'list', item: 'file' },
  valueSchema: props => v.array(fileRefSchema).max(props.maxFiles)
    .refine(files => files.every(file => !fileLimit(file, { ...props, accept: imageFormats })), 'Use images within the configured limits.'),
  isEmpty: value => value === null || value === undefined || Array.isArray(value) && value.length === 0,
  ai: { description: 'PNG, JPEG or WebP photo attachments with length, size and optional crop ratio settings.' },
})
