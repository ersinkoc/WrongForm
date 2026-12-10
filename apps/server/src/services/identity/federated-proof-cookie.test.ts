import { expect, test } from 'vitest'
import { createFederatedProofCookie } from './federated-proof-cookie.js'

const proof = createFederatedProofCookie('wf_saml', id => `/api/v1/auth/saml/${id}/acs`, 'None')
const path = '/api/v1/auth/saml/provider/acs'

test('writes a securely prefixed proof and expires the previous name on the same callback path', () => {
  const headers = new Headers()
  proof.write(headers, 'provider', 'fixture-proof', 300)
  expect(headers.getSetCookie()).toEqual([
    `__Secure-wf_saml=fixture-proof; Path=${path}; Max-Age=300; Secure; HttpOnly; SameSite=None`,
    `wf_saml=; Path=${path}; Max-Age=0; Secure; HttpOnly; SameSite=None`,
  ])
  const cleared = new Headers()
  proof.write(cleared, 'provider', '', 0)
  expect(cleared.getSetCookie()).toEqual([
    `__Secure-wf_saml=; Path=${path}; Max-Age=0; Secure; HttpOnly; SameSite=None`,
    `wf_saml=; Path=${path}; Max-Age=0; Secure; HttpOnly; SameSite=None`,
  ])
})

test('uses the legacy proof only when a prefixed cookie is absent', () => {
  const read = (cookie: string) => proof.read(new Request('https://forms.example.test' + path, { headers: { cookie } }))
  const legacy = 'wf_saml=legacy-proof'
  expect(read(legacy)).toBe('legacy-proof')
  expect(read(`${legacy}; __Secure-wf_saml=new-proof`)).toBe('new-proof')
  expect(read(`${legacy}; __Secure-wf_saml=`)).toBe('')
  expect(read(`${legacy}; __Secure-wf_saml=one; __Secure-wf_saml=two`)).toBeUndefined()
  expect(read(`${legacy}; wf_saml=another-legacy-proof`)).toBeUndefined()
})
