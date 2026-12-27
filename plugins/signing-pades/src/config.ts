import { v } from '@oxog/vld'
import { tsaCertificateField, tsaUrlField } from './tsa.js'

export const signingConfig = v.strictObject({
  tsaUrl: tsaUrlField.meta({ title: 'Timestamp service address',
    'x-wrongform-label': { en: 'Timestamp service address', tr: 'Zaman damgası hizmeti adresi' },
    'x-wrongform-help': {
      en: 'The HTTPS address of an RFC 3161 service. It also needs a certificate.',
      tr: 'RFC 3161 hizmetinin HTTPS adresi. Sertifikasıyla birlikte girilir.',
    } }).exactOptional(),
  tsaCertificate: tsaCertificateField.meta({ title: 'Timestamp service certificate',
    'x-wrongform-label': { en: 'Timestamp service certificate', tr: 'Zaman damgası hizmeti sertifikası' },
    'x-wrongform-help': {
      en: 'The certificate in PEM format.',
      tr: 'PEM biçimindeki sertifika.',
    } }).exactOptional(),
}).refine(value => (value.tsaUrl === undefined) === (value.tsaCertificate === undefined),
  'The timestamp authority requires both the endpoint URL and the pinned certificate.')
