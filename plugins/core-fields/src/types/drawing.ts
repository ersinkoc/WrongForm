import { v } from '@oxog/vld'
import { defineFieldType, fileRefSchema } from '@wrongform/plugin-sdk/client'
import type { FileRef } from '@wrongform/plugin-sdk/client'
import { capturedImageSchema } from './captured-image.js'
import { imageFormats } from './image.js'

const dimension = v.number().int().min(64).max(2048)
const propsSchema = v.strictObject({
  width: dimension.default(720).meta({ title: 'builder.drawingWidth' }),
  height: dimension.default(360).meta({ title: 'builder.drawingHeight' }),
  background: fileRefSchema.refine(file => imageFormats.includes(file.mime.toLowerCase()), 'Use a PNG, JPEG or WebP background.')
    .meta({ 'x-wrongform-ui': 'file-reference' }).exactOptional(),
})
export type DrawingProps = v.infer<typeof propsSchema>
export const drawingField = defineFieldType<DrawingProps, FileRef>({
  name: 'drawing', version: 1, kind: 'field', category: 'media', icon: 'text',
  label: { en: 'Drawing', tr: 'Çizim' }, propsSchema, defaultProps: propsSchema.parse({}), exprType: 'file',
  valueSchema: () => capturedImageSchema,
  ai: { description: 'Freehand drawing on a configurable canvas. Stores a PNG image as a file reference.' },
})
