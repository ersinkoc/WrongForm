import { readPreferredCookie } from '../../http/security.js'

export function createFederatedProofCookie(legacyName: string, callbackPath: (id: string) => string, sameSite: 'Lax' | 'None') {
  const name = `__Secure-${legacyName}`
  return {
    read: (request: Request) => readPreferredCookie(request, name, legacyName),
    write(headers: Headers, providerId: string, value: string, maxAge: number) {
      const path = callbackPath(providerId)
      const flags = `Secure; HttpOnly; SameSite=${sameSite}`
      headers.append('Set-Cookie', `${name}=${value}; Path=${path}; Max-Age=${maxAge}; ${flags}`)
      headers.append('Set-Cookie', `${legacyName}=; Path=${path}; Max-Age=0; ${flags}`)
    },
  }
}
