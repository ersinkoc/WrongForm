import { createHmac, createSecretKey, hkdfSync, timingSafeEqual } from 'node:crypto'
import { currentKey } from '@wrongform/kernel'
import type { InstallationKeySource } from '@wrongform/kernel'

export interface FileUrlGrant {
  readonly fileId: string
  readonly tenantId: string
  readonly disposition: 'attachment' | 'inline'
}

const fileIdPattern = /^fil_[0-9A-HJKMNP-TV-Z]{26}$/u
const tenantIdPattern = /^tnt_[0-9A-HJKMNP-TV-Z]{26}$/u
const proofPattern = /^(tnt_[0-9A-HJKMNP-TV-Z]{26})\.([ai])\.([A-Za-z0-9_-]{43})$/u
const expiryPattern = /^[1-9][0-9]{0,15}$/u
export const fileUrlSeconds = 300

const signingDomains = { file: 'wrongform.private-file-url.v1', 'privacy-archive': 'wrongform.privacy-archive-url.v1', document: 'wrongform.document-url.v1',
  'document-batch': 'wrongform.document-batch-url.v1',
  'respondent-receipt': 'wrongform.respondent-receipt-url.v1' }


export function createSignedFileUrls(masterKey: InstallationKeySource, publicUrl: string, purpose: keyof typeof signingDomains = 'file') {
  const domain = signingDomains[purpose]
  const lifetime = purpose === 'respondent-receipt' ? 3_600 : fileUrlSeconds
  const key = createSecretKey(Buffer.from(hkdfSync('sha256', currentKey(masterKey), 'wrongform', domain, 32)))
  const origin = new URL(publicUrl).origin

  function digest({ fileId, tenantId, disposition }: FileUrlGrant, expires: number) {
    return createHmac('sha256', key).update(JSON.stringify([fileId, tenantId, disposition, expires])).digest()
  }

  function issue(grant: FileUrlGrant, now: Date, installationUrl?: URL) {
    const expires = Math.floor(now.getTime() / 1000) + lifetime
    if (!fileIdPattern.test(grant.fileId) || !tenantIdPattern.test(grant.tenantId) || !Number.isSafeInteger(expires) || expires <= 0) {
      throw new TypeError('Invalid file link grant')
    }
    const kind = grant.disposition === 'inline' ? 'i' : 'a'
    const proof = `${grant.tenantId}.${kind}.${digest(grant, expires).toString('base64url')}`
    const url = new URL(`/files/${grant.fileId}`, installationUrl?.origin ?? origin)
    url.searchParams.set('exp', String(expires))
    url.searchParams.set('sig', proof)
    return { url: url.href, expiresAt: new Date(expires * 1000).toISOString() }
  }

  function verify(fileId: string, expiry: string | null, signature: string | null, now: Date): FileUrlGrant | undefined {
    if (!fileIdPattern.test(fileId) || expiry === null || !expiryPattern.test(expiry) || signature === null) return
    const expires = Number(expiry)
    const epoch = Math.floor(now.getTime() / 1000)
    if (!Number.isSafeInteger(expires) || !Number.isSafeInteger(epoch) || expires <= epoch || expires > epoch + lifetime) return
    const [, tenantId, kind, mac] = proofPattern.exec(signature) ?? []
    if (!tenantId || !mac) return
    const actual = Buffer.from(mac, 'base64url')
    if (actual.byteLength !== 32 || actual.toString('base64url') !== mac) return
    const grant: FileUrlGrant = { fileId, tenantId, disposition: kind === 'i' ? 'inline' : 'attachment' }
    if (timingSafeEqual(actual, digest(grant, expires))) return grant
  }

  return { issue, verify }
}
