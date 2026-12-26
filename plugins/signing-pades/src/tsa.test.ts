import type { PluginNetContext } from '@wrongform/plugin-sdk'
import { expect, test } from 'vitest'
import { signingConfig } from './config.js'
import { createHttpTimestampAuthority, isPublicHttpsUrl, parseTimestampAuthority, pemToDer } from './tsa.js'

const pem = '-----BEGIN CERTIFICATE-----\nMAA=\n-----END CERTIFICATE-----\n'
const configured = { tsaUrl: 'https://tsa.example.com/stamp', tsaCertificate: pem }
const authority = { url: new URL('https://tsa.example.com/stamp'), certificate: new Uint8Array([0x30, 0x00]) }
const signal = new AbortController().signal
const request = new Uint8Array([0x30, 0x05])

test('the shared schema accepts the merged configuration for both providers', () => {
  expect(signingConfig.safeParse({}).success).toBe(true)
  expect(signingConfig.safeParse(configured).success).toBe(true)
  expect(signingConfig.safeParse({ tsaUrl: 'http://tsa.example.com/stamp' }).success).toBe(false)
  expect(signingConfig.safeParse({ tsaUrl: 'https://tsa.example.com/stamp', tsaCertificate: 'garbage' }).success).toBe(false)
  expect(signingConfig.safeParse({ tsaUrl: configured.tsaUrl }).success).toBe(false)
  expect(signingConfig.safeParse({ tsaCertificate: pem }).success).toBe(false)
})

test('pemToDer decodes a PEM certificate into complete DER bytes', () => {
  expect([...pemToDer(pem)]).toEqual([0x30, 0x00])
  expect(() => pemToDer('-----BEGIN CERTIFICATE-----\n!!!!\n-----END CERTIFICATE-----\n')).toThrow(/base64/u)
  expect(() => pemToDer('-----BEGIN CERTIFICATE-----\nQUJD\n-----END CERTIFICATE-----\n')).toThrow(/DER/u)
})

test('parseTimestampAuthority requires both settings from the platform configuration', () => {
  for (const value of [undefined, {}, { tsaUrl: configured.tsaUrl }, { tsaCertificate: pem }]) {
    expect(() => parseTimestampAuthority(value)).toThrow(/not configured/u)
  }
  const parsed = parseTimestampAuthority(configured)
  expect(parsed.url.href).toBe('https://tsa.example.com/stamp')
  expect([...parsed.certificate]).toEqual([0x30, 0x00])
})

test('isPublicHttpsUrl requires an HTTPS public domain name', () => {
  expect(isPublicHttpsUrl(configured.tsaUrl).hostname).toBe('tsa.example.com')
  expect(() => isPublicHttpsUrl('http://tsa.example.com/stamp')).toThrow(/HTTPS/u)
  expect(() => isPublicHttpsUrl('https://user:secret@tsa.example.com/stamp')).toThrow(/credentials/u)
  expect(() => isPublicHttpsUrl('https://tsa.example.com/stamp#fragment')).toThrow(/fragment/u)
  expect(() => isPublicHttpsUrl('https://localhost/stamp')).toThrow(/domain name/u)
  expect(() => isPublicHttpsUrl('https://tsa.local/stamp')).toThrow(/domain name/u)
  expect(() => isPublicHttpsUrl('https://10.0.0.5/stamp')).toThrow(/domain name/u)
  expect(() => isPublicHttpsUrl('https://[::1]/stamp')).toThrow(/domain name/u)
  expect(() => isPublicHttpsUrl('https://intranet/stamp')).toThrow(/domain name/u)
})

test('the authority posts an RFC 3161 query and returns the timestamp reply', async () => {
  const calls: { url: string; init: RequestInit }[] = []
  const net: Pick<PluginNetContext, 'fetch'> = { async fetch(url, init) {
    calls.push({ url, init: init ?? {} })
    return new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { 'Content-Type': 'application/timestamp-reply' } })
  } }
  const reply = await createHttpTimestampAuthority(authority, net).reply(request, signal)
  expect([...reply]).toEqual([1, 2, 3])
  expect(calls).toHaveLength(1)
  expect(calls[0]?.url).toBe('https://tsa.example.com/stamp')
  expect(calls[0]?.init.method).toBe('POST')
  expect(calls[0]?.init.redirect).toBe('error')
  const headers = new Headers(calls[0]?.init.headers)
  expect(headers.get('content-type')).toBe('application/timestamp-query')
  expect(headers.get('accept')).toBe('application/timestamp-reply')
  expect([...calls[0]?.init.body as Uint8Array]).toEqual([0x30, 0x05])
})

test('the authority refuses redirects, provider failures and unexpected replies', async () => {
  const redirected: Pick<PluginNetContext, 'fetch'> = { async fetch() { throw new Error('Redirects are disabled for the request') } }
  await expect(createHttpTimestampAuthority(authority, redirected).reply(request, signal)).rejects.toThrow(/before a reply/u)
  const failing: Pick<PluginNetContext, 'fetch'> = { async fetch() { return new Response(null, { status: 503 }) } }
  await expect(createHttpTimestampAuthority(authority, failing).reply(request, signal)).rejects.toThrow(/status 503/u)
  const wrongType: Pick<PluginNetContext, 'fetch'> = { async fetch() { return new Response('no', { status: 200, headers: { 'Content-Type': 'text/plain' } }) } }
  await expect(createHttpTimestampAuthority(authority, wrongType).reply(request, signal)).rejects.toThrow(/content type/u)
  const oversized: Pick<PluginNetContext, 'fetch'> = { async fetch() {
    return new Response(new Uint8Array(24 * 1024 + 1), { status: 200, headers: { 'Content-Type': 'application/timestamp-reply' } })
  } }
  await expect(createHttpTimestampAuthority(authority, oversized).reply(request, signal)).rejects.toThrow(/size limit/u)
  const aborted = new AbortController()
  aborted.abort()
  await expect(createHttpTimestampAuthority(authority, { async fetch() { return new Response(null, { status: 200 }) } })
    .reply(request, aborted.signal)).rejects.toThrow()
})

test('failure paths release the response body before throwing', async () => {
  let cancelled = 0
  const failingBody = new ReadableStream<Uint8Array>({ cancel() { cancelled++ } })
  const failing: Pick<PluginNetContext, 'fetch'> = { async fetch() { return new Response(failingBody, { status: 503 }) } }
  await expect(createHttpTimestampAuthority(authority, failing).reply(request, signal)).rejects.toThrow(/status 503/u)
  const wrongTypeBody = new ReadableStream<Uint8Array>({ cancel() { cancelled++ } })
  const wrongType: Pick<PluginNetContext, 'fetch'> = { async fetch() {
    return new Response(wrongTypeBody, { status: 200, headers: { 'Content-Type': 'text/plain' } })
  } }
  await expect(createHttpTimestampAuthority(authority, wrongType).reply(request, signal)).rejects.toThrow(/content type/u)
  expect(cancelled).toBe(2)
})

test('a declared oversized reply is refused before buffering', async () => {
  let cancelled = 0
  const body = new ReadableStream<Uint8Array>({ cancel() { cancelled++ } })
  const oversized: Pick<PluginNetContext, 'fetch'> = { async fetch() {
    return new Response(body, { status: 200, headers: { 'Content-Type': 'application/timestamp-reply', 'Content-Length': String(24 * 1024 + 1) } })
  } }
  await expect(createHttpTimestampAuthority(authority, oversized).reply(request, signal)).rejects.toThrow(/size limit/u)
  expect(cancelled).toBe(1)
})

test('stops reading an undeclared oversized reply at the limit', async () => {
  let sent = 0
  let cancelled = 0
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (++sent > 8) controller.close()
      else controller.enqueue(new Uint8Array(16 * 1024))
    },
    cancel() { cancelled++ },
  }, { highWaterMark: 0 })
  const endless: Pick<PluginNetContext, 'fetch'> = { async fetch() {
    return new Response(body, { status: 200, headers: { 'Content-Type': 'application/timestamp-reply' } })
  } }
  await expect(createHttpTimestampAuthority(authority, endless).reply(request, signal)).rejects.toThrow(/size limit/u)
  expect({ sent, cancelled }).toEqual({ sent: 2, cancelled: 1 })
})
