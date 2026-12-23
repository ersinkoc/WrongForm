import { readUniqueCookie } from '../../http/security.js'

export function createFederatedProofCookie(name: `__Secure-${string}`, callbackPath: (id: string) => string, sameSite: 'Lax' | 'None') {
  return {
    read: (request: Request) => readUniqueCookie(request, name),
    write(headers: Headers, providerId: string, value: string, maxAge: number) {
      headers.append('Set-Cookie', `${name}=${value}; Path=${callbackPath(providerId)}; Max-Age=${maxAge}; Secure; HttpOnly; SameSite=${sameSite}`)
    },
  }
}
