import { fileRefSchema } from '@wrongform/plugin-sdk/client'

export const capturedImageSchema = fileRefSchema.refine(file => file.mime === 'image/png' && file.size > 0, 'Use a PNG image.')
  .meta({ examples: [{ fileId: 'capture-fixture', name: 'capture.png', mime: 'image/png', size: 1024 }] })
