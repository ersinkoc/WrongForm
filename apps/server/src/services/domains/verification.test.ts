import { createOpaqueToken } from '@wrongform/kernel'
import type { createSafeFetch } from '@wrongform/kernel'
import { expect, test, vi } from 'vitest'
import { createDomainProofCheck } from './verification.js'

const hostname = 'forms.example.test'
const proof = createOpaqueToken()
const signal = new AbortController().signal

test('checks exactly one TXT record and combines only chunks within that record', async () => {
  const txt = vi.fn<(host: string, signal: AbortSignal) => Promise<string[][]>>()
  const check = createDomainProofCheck({ txt })
  const first = proof.slice(0, 20)
  const second = proof.slice(20)
  txt.mockResolvedValueOnce([[first], [second]]).mockResolvedValueOnce([['unrelated'], [first, second]])
  const input = { method: 'dns', hostname, proof, signal } as const
  await expect(check(input)).resolves.toBe(false)
  await expect(check(input)).resolves.toBe(true)
  expect(txt).toHaveBeenLastCalledWith('_wrongform-verify.forms.example.test.', expect.any(AbortSignal))
})

test('accepts only the bounded successful HTTP proof body', async () => {
  const path = `http://${hostname}/.well-known/wrongform-verify/${proof}`
  const fetch = vi.fn<ReturnType<typeof createSafeFetch>>()
  fetch.mockResolvedValueOnce(new Response(proof, { status: 201 }))
    .mockResolvedValueOnce(new Response('unrelated'))
    .mockResolvedValueOnce(new Response(proof + '\n'))
    .mockRejectedValueOnce(new Error('Network failed'))
  const check = createDomainProofCheck({ fetchForHost: host => { expect(host).toBe(hostname); return fetch } })
  const input = { method: 'http', hostname, proof, signal } as const
  await expect(check(input)).resolves.toBe(false)
  await expect(check(input)).resolves.toBe(false)
  await expect(check(input)).resolves.toBe(true)
  await expect(check(input)).resolves.toBe(false)
  expect(fetch).toHaveBeenLastCalledWith(path, { method: 'GET', redirect: 'error', timeoutMs: 3000, signal: expect.any(AbortSignal) })
})
