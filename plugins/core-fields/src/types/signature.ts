import { v } from '@oxog/vld'
import { defineFieldType, fileRefSchema } from '@wrongform/plugin-sdk/client'
import type { FileRef } from '@wrongform/plugin-sdk/client'

const propsSchema = v.strictObject({
  penColor: v.string().trim().toLowerCase().regex(/^#[0-9a-f]{6}$/u).meta({ 'x-wrongform-ui': 'color' }).default('#17223a'),
  requireDrawn: v.boolean().default(false),
})
export type SignatureProps = v.infer<typeof propsSchema>
export const signatureField = defineFieldType<SignatureProps, FileRef>({
  name: 'signature', version: 1, kind: 'field', category: 'media', icon: 'text', pii: true,
  label: { en: 'Signature', tr: 'İmza' }, propsSchema, defaultProps: propsSchema.parse({}), exprType: 'file',
  valueSchema: () => fileRefSchema.refine(file => file.mime === 'image/png' && file.size > 0, 'Use a PNG signature.')
    .meta({ examples: [{ fileId: 'signature-fixture', name: 'signature.png', mime: 'image/png', size: 1024 }] }),
  ai: { description: 'A signature image created by drawing strokes or, if permitted, by entering a name.' },
})
