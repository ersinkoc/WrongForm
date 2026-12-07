import { v } from '@oxog/vld'
import { defineFieldType } from '@wrongform/plugin-sdk/client'
import type { FileRef } from '@wrongform/plugin-sdk/client'
import { capturedImageSchema } from './captured-image.js'

const propsSchema = v.strictObject({
  penColor: v.string().trim().toLowerCase().regex(/^#[0-9a-f]{6}$/u).meta({ 'x-wrongform-ui': 'color' }).default('#17223a'),
  requireDrawn: v.boolean().default(false),
})
export type SignatureProps = v.infer<typeof propsSchema>
export const signatureField = defineFieldType<SignatureProps, FileRef>({
  name: 'signature', version: 1, kind: 'field', category: 'media', icon: 'text', pii: true,
  label: { en: 'Signature', tr: 'İmza' }, propsSchema, defaultProps: propsSchema.parse({}), exprType: 'file',
  valueSchema: () => capturedImageSchema,
  ai: { digitize: { type: 'signature' }, description: 'A signature image created by drawing strokes or, if permitted, by entering a name.' },
})
