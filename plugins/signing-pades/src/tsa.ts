import { v } from '@oxog/vld'
import type { PluginNetContext } from '@wrongform/plugin-sdk'
import { readElement } from './der.js'
import type { TimestampAuthority } from './timestamp.js'

const maximumReplyBytes = 24 * 1024

export const tsaUrlField = v.string().max(2048).regex(/^https:\/\//u)
export const tsaCertificateField = v.string().max(16384)
  .regex(/^-----BEGIN CERTIFICATE-----\r?\n[A-Za-z0-9+/=\r\n]+\r?\n-----END CERTIFICATE-----\r?\n?$/u)

const authorityConfig = v.strictObject({ tsaUrl: tsaUrlField, tsaCertificate: tsaCertificateField })

export function isPublicHttpsUrl(value: string): URL {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new Error('The timestamp authority URL is not a valid absolute URL')
  }
  if (url.protocol !== 'https:') throw new Error('The timestamp authority URL must use HTTPS')
  if (url.username || url.password) throw new Error('The timestamp authority URL must not contain credentials')
  if (url.hash) throw new Error('The timestamp authority URL must not contain a fragment')
  const hostname = url.hostname.replace(/^\[|\]$/gu, '')
  if (!hostname.includes('.') || hostname.includes(':') || hostname === 'localhost' || hostname.endsWith('.localhost') ||
      hostname.endsWith('.local') || /^(?:\d{1,3}\.){3}\d{1,3}$/u.test(hostname)) {
    throw new Error('The timestamp authority host must be a public domain name')
  }
  return url
}

export function pemToDer(pem: string): Uint8Array {
  const body = pem.trim().split(/\r?\n/).filter(line => !line.startsWith('-----')).join('')
  let binary: string
  try {
    binary = atob(body)
  } catch {
    throw new Error('The timestamp authority certificate is not valid base64')
  }
  const der = Uint8Array.from(binary, character => character.charCodeAt(0))
  try {
    const element = readElement(der, 0)
    if (element.tag !== 0x30 || element.end !== der.byteLength) throw new Error('incomplete DER sequence')
  } catch {
    throw new Error('The timestamp authority certificate is not a complete DER structure')
  }
  return der
}

export function parseTimestampAuthority(platform: unknown): { url: URL; certificate: Uint8Array } {
  const parsed = authorityConfig.safeParse(platform)
  if (!parsed.success) throw new Error('The timestamp authority is not configured or its configuration is invalid')
  return { url: isPublicHttpsUrl(parsed.data.tsaUrl), certificate: pemToDer(parsed.data.tsaCertificate) }
}

export function createHttpTimestampAuthority(config: { url: URL; certificate: Uint8Array },
  net: Pick<PluginNetContext, 'fetch'>): TimestampAuthority {
  return {
    certificate: config.certificate,
    async reply(request, signal) {
      signal.throwIfAborted()
      let response: Response
      try {
        response = await net.fetch(config.url.href, {
          method: 'POST', redirect: 'error', signal, timeoutMs: 10_000,
          headers: { 'Content-Type': 'application/timestamp-query', Accept: 'application/timestamp-reply' },
          body: new Uint8Array(request),
        })
      } catch (error) {
        signal.throwIfAborted()
        throw new Error('The timestamp authority request failed before a reply was received', { cause: error })
      }
      if (!response.ok) {
        void response.body?.cancel().catch(() => {})
        throw new Error(`The timestamp authority request failed with status ${response.status}`)
      }
      if (!(response.headers.get('content-type') ?? '').toLowerCase().includes('application/timestamp-reply')) {
        void response.body?.cancel().catch(() => {})
        throw new Error('The timestamp authority returned an unexpected content type')
      }
      const declared = response.headers.get('content-length')
      if (declared !== null && Number(declared) > maximumReplyBytes) {
        void response.body?.cancel().catch(() => {})
        throw new Error('The timestamp authority reply exceeds the size limit')
      }
      const reader = response.body?.getReader()
      if (!reader) return new Uint8Array(0)
      const chunks: Uint8Array[] = []
      let total = 0
      try {
        for (;;) {
          const { done, value } = await reader.read()
          if (done) break
          total += value.byteLength
          if (total > maximumReplyBytes) {
            await reader.cancel().catch(() => {})
            throw new Error('The timestamp authority reply exceeds the size limit')
          }
          chunks.push(value)
        }
      } finally {
        reader.releaseLock()
      }
      const reply = new Uint8Array(total)
      let offset = 0
      for (const chunk of chunks) { reply.set(chunk, offset); offset += chunk.byteLength }
      return reply
    },
  }
}
