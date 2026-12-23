import { expect, test } from 'vitest'
import { createFederatedProofCookie } from './federated-proof-cookie.js'

const proof = createFederatedProofCookie('__Secure-wf_saml', id => `/api/v1/auth/saml/${id}/acs`, 'None')
const path = '/api/v1/auth/saml/provider/acs'

test('writes and clears a securely prefixed proof on the callback path', () => {
  const headers = new Headers()
  proof.write(headers, 'provider', 'fixture-proof', 300)
  proof.write(headers, 'provider', '', 0)
  expect(headers.getSetCookie()).toEqual([
    `__Secure-wf_saml=fixture-proof; Path=${path}; Max-Age=300; Secure; HttpOnly; SameSite=None`,
    `__Secure-wf_saml=; Path=${path}; Max-Age=0; Secure; HttpOnly; SameSite=None`,
  ])
})

test('reads only one prefixed proof', () => {
  const read = (cookie: string) => proof.read(new Request('https://forms.example.test' + path, { headers: { cookie } }))
  expect(read('wf_saml=unprefixed; __Secure-wf_saml=proof')).toBe('proof')
  expect(read('wf_saml=unprefixed')).toBeUndefined()
  expect(read('__Secure-wf_saml=one; __Secure-wf_saml=two')).toBeUndefined()
})
