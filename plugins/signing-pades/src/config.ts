import { v } from '@oxog/vld'
import { tsaCertificateField, tsaUrlField } from './tsa.js'

export const signingConfig = v.strictObject({
  tsaUrl: tsaUrlField.exactOptional(),
  tsaCertificate: tsaCertificateField.exactOptional(),
}).refine(value => (value.tsaUrl === undefined) === (value.tsaCertificate === undefined),
  'The timestamp authority requires both the endpoint URL and the pinned certificate.')
