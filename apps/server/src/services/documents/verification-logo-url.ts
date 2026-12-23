import { createHmac, createSecretKey, hkdfSync, timingSafeEqual } from 'node:crypto'
import { currentKey } from '@wrongform/kernel'
import type { InstallationKeySource } from '@wrongform/kernel'
import { fileUrlSeconds } from '../files/signed-url.js'

export const verificationRoutePath = '/api/public/v1/verify/{verifyCode}'

interface LogoScope {
  readonly code: string
  readonly fileId: string
  readonly sha256: string
}

export function createVerificationLogoUrls(masterKey: InstallationKeySource) {
  const purpose = 'wrongform.document-verification-logo.v1'
  const key = createSecretKey(Buffer.from(hkdfSync('sha256', currentKey(masterKey), 'wrongform', purpose, 32)))
  const signature = (scope: LogoScope, expires: number) => createHmac('sha256', key)
    .update(JSON.stringify([scope.code, scope.fileId, scope.sha256, expires])).digest('base64url')

  return {
    issue(scope: LogoScope, now: Date) {
      const expires = Math.floor(now.getTime() / 1000) + fileUrlSeconds
      return verificationRoutePath.replace('{verifyCode}', scope.code) + '/logo?exp=' + expires + '&sig=' + signature(scope, expires)
    },
    verify(scope: LogoScope, parameters: URLSearchParams, now: Date) {
      const expiry = parameters.get('exp')
      const proof = parameters.get('sig')
      if (expiry === null || !/^[1-9][0-9]{0,15}$/u.test(expiry) || proof === null || !/^[A-Za-z0-9_-]{43}$/u.test(proof)) return false
      const expires = Number(expiry)
      const current = Math.floor(now.getTime() / 1000)
      if (!Number.isSafeInteger(expires) || expires <= current || expires > current + fileUrlSeconds) return false
      return timingSafeEqual(Buffer.from(proof), Buffer.from(signature(scope, expires)))
    },
  }
}
