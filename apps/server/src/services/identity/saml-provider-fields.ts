import { X509Certificate } from 'node:crypto'
import { v } from '@oxog/vld'
import { WfError } from '@wrongform/kernel'

export const samlIdentifier = v.string().min(1).max(1024).regex(/^[^\s\p{Cc}]+$/u)
export const samlEntryPoint = v.string().max(2048).refine(value => {
  const address = URL.parse(value)
  return address?.protocol === 'https:' && !address.username && !address.password && !address.hash &&
    !address.searchParams.has('SAMLRequest') && !address.searchParams.has('RelayState')
}, 'Expected an HTTPS SAML sign-in URL.')
const pem = v.string().trim().min(1).max(16_384).regex(/^-----BEGIN CERTIFICATE-----\r?\n(?:[A-Za-z0-9+/]+={0,2}\r?\n)+-----END CERTIFICATE-----$/u)
export const samlCertificates = v.array(pem).min(1).max(5)

export function normalizeSamlCertificates(values: readonly string[], now: Date): string[] {
  const time = now.getTime()
  const seen = new Set<string>()
  const normalized: string[] = []
  for (const value of values) {
    try {
      const certificate = new X509Certificate(value)
      if (certificate.validFromDate.getTime() > time || certificate.validToDate.getTime() <= time || seen.has(certificate.fingerprint256)) {
        throw new Error('Invalid SAML certificate')
      }
      normalized.push(certificate.toString().trim())
      seen.add(certificate.fingerprint256)
    } catch { throw new WfError('validation.saml_certificate', 'Choose distinct, currently valid SAML signing certificates') }
  }
  return normalized
}
