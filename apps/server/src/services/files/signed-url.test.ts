import { expect, test } from 'vitest'
import { createSignedFileUrls } from './signed-url.js'

const now = new Date('2030-07-14T09:30:00.789Z')
const fileId = 'fil_01ARZ3NDEKTSV4RRFFQ69G5FAV'
const otherFile = 'fil_01ARZ3NDEKTSV4RRFFQ69G5FAW'
const tenantId = 'tnt_01ARZ3NDEKTSV4RRFFQ69G5FAV'
const otherTenant = 'tnt_01ARZ3NDEKTSV4RRFFQ69G5FAW'
const key = new Uint8Array(32).fill(59)
const signer = createSignedFileUrls(key, 'https://forms.example.test/path')
const grant = { fileId, tenantId, disposition: 'inline' } as const

function signed() {
  const result = signer.issue(grant, now)
  const url = new URL(result.url)
  const exp = url.searchParams.get('exp') ?? expect.unreachable('Missing expiry')
  const sig = url.searchParams.get('sig') ?? expect.unreachable('Missing signature')
  return { result, url, exp, sig }
}

test('issues a five-minute URL using the configured origin', () => {
  const { result, url, exp, sig } = signed()
  expect(url.origin).toBe('https://forms.example.test')
  expect(url.pathname).toBe('/files/' + fileId)
  expect(url.searchParams.size).toBe(2)
  expect(result.expiresAt).toBe('2030-07-14T09:35:00.000Z')
  expect(signer.verify(fileId, exp, sig, now)).toEqual(grant)
  expect(signer.verify(fileId, exp, sig, new Date('2030-07-14T09:34:59.999Z'))).toEqual(grant)
  expect(signer.verify(fileId, exp, sig, new Date(result.expiresAt))).toBeUndefined()
})

test('binds file, tenant, disposition, expiry and installation key', () => {
  const { exp, sig } = signed()
  expect(signer.verify(otherFile, exp, sig, now)).toBeUndefined()
  expect(signer.verify(fileId, exp, sig.replace(tenantId, otherTenant), now)).toBeUndefined()
  expect(signer.verify(fileId, exp, sig.replace('.i.', '.a.'), now)).toBeUndefined()
  expect(signer.verify(fileId, String(Number(exp) - 1), sig, now)).toBeUndefined()
  const another = createSignedFileUrls(new Uint8Array(32).fill(60), 'https://forms.example.test')
  expect(another.verify(fileId, exp, sig, now)).toBeUndefined()
  expect(signer.verify(fileId, exp, sig, new Date(now.getTime() - 1_000))).toBeUndefined()
})

test('keeps signatures separate across private download purposes on one installation', () => {
  const purposes = ['file', 'privacy-archive', 'document', 'document-batch', 'respondent-receipt'] as const
  const signers = purposes.map(purpose => ({
    purpose, signer: createSignedFileUrls(key, 'https://forms.example.test/path', purpose),
  }))
  for (const issuer of signers) {
    // At 55 minutes, a receipt and a new attachment have the same valid expiry.
    const issuedAt = issuer.purpose === 'respondent-receipt' ? new Date(now.getTime() - 3_300_000) : now
    const url = new URL(issuer.signer.issue(grant, issuedAt).url)
    for (const verifier of signers) {
      expect(verifier.signer.verify(fileId, url.searchParams.get('exp'), url.searchParams.get('sig'), now))
        .toEqual(verifier.purpose === issuer.purpose ? grant : undefined)
    }
  }
})

test('accepts a canonical attachment signature and rejects malformed scope or expiry', () => {
  const attachment = { ...grant, disposition: 'attachment' } as const
  const url = new URL(signer.issue(attachment, now).url)
  const exp = url.searchParams.get('exp')
  const sig = url.searchParams.get('sig') ?? expect.unreachable()
  expect(signer.verify(fileId, exp, sig, now)).toEqual(attachment)
  expect(signer.verify(fileId, exp, sig + '=', now)).toBeUndefined()
  expect(signer.verify(fileId, '0' + exp, sig, now)).toBeUndefined()
  expect(signer.verify(fileId, null, sig, now)).toBeUndefined()
  expect(signer.verify(fileId, exp, null, now)).toBeUndefined()
  expect(signer.verify('../../asset', exp, sig, now)).toBeUndefined()
  expect(() => signer.issue({ ...grant, tenantId: 'other' }, now)).toThrow('Invalid file link grant')
})
