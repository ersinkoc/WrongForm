import { lookup as dnsLookup } from 'node:dns/promises'
import { isIP } from 'node:net'
import { createClient } from '@oxog/requestkit'
import type { HttpMethod, RequestTransport } from '@oxog/requestkit'
import type { PluginNetContext } from '@wrongform/plugin-sdk'
import { WfError } from '../errors.js'
import { createPublicAddressPolicy } from './address-policy.js'
import type { ResolvedAddress } from './address-policy.js'
import { createPinnedTransport } from './pinned-transport.js'

const redirectStatuses = [301, 302, 303, 307, 308]
const requestMethods: readonly string[] = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']
const transportHeaders = ['host', 'connection', 'transfer-encoding', 'content-length', 'proxy-authorization',
  'proxy-connection', 'keep-alive', 'upgrade', 'te', 'trailer', 'expect']
const bodyHeaders = ['content-type', 'content-encoding', 'content-language', 'content-location']

interface SafeFetchOptions {
  readonly lookup?: (host: string) => Promise<readonly ResolvedAddress[]>
  readonly connect?: (address: ResolvedAddress) => RequestTransport
  readonly maximumBytes?: number
  readonly addressAllowed?: (url: URL, target: ResolvedAddress) => boolean
}

function targetUrl(raw: string, base?: URL): URL {
  const url = URL.parse(raw, base)
  if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new WfError('network.invalid_url', 'Expected an HTTP or HTTPS URL without credentials')
  }
  if (url.hostname.endsWith('.')) url.hostname = url.hostname.slice(0, -1)
  url.hash = ''
  return url
}

function canReach(host: string, allowed: readonly string[]): boolean {
  // '*' grants the platform-scoped public egress transport to trusted core plugins.
  return allowed.some(rule => rule === '*' || (rule.startsWith('*.')
    ? host.length > rule.length - 1 && host.endsWith(rule.slice(1))
    : host === rule))
}

function withSignal<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason)
    signal.addEventListener('abort', abort, { once: true })
    const cleanup = () => signal.removeEventListener('abort', abort)
    void work.then(value => { cleanup(); resolve(value) }, error => { cleanup(); reject(error) })
    if (signal.aborted) { cleanup(); abort() }
  })
}

function tooLarge(): WfError {
  return new WfError('network.response_too_large', 'The response exceeds the configured size limit')
}

function networkError(error: unknown, signal: AbortSignal, deadline: AbortSignal): WfError {
  if (deadline.aborted) return new WfError('network.timeout', 'The network request timed out')
  if (signal.aborted) return new WfError('network.cancelled', 'The network request was cancelled')
  if (error instanceof WfError) return error
  return new WfError('network.request_failed', 'The network request failed')
}

async function bufferBody(body: ReadableStream<Uint8Array>, maximum: number, signal: AbortSignal) {
  const reader = body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    while (true) {
      const chunk = await withSignal(reader.read(), signal)
      if (chunk.done) return Buffer.concat(chunks, size)
      size += chunk.value.byteLength
      if (size > maximum) throw tooLarge()
      chunks.push(chunk.value)
    }
  } catch (error) {
    void reader.cancel().catch(() => {})
    throw error
  } finally { reader.releaseLock() }
}

function streamBody(body: ReadableStream<Uint8Array>, maximum: number, signal: AbortSignal, deadline: AbortSignal) {
  const reader = body.getReader()
  let controller: ReadableStreamDefaultController<Uint8Array>
  let size = 0
  let finished = false

  function finish() {
    finished = true
    signal.removeEventListener('abort', abort)
    reader.releaseLock()
  }

  function cancel() {
    const cancelled = reader.cancel().catch(() => {})
    finish()
    return cancelled
  }

  function fail(error: unknown) {
    controller.error(networkError(error, signal, deadline))
    void cancel()
  }

  function abort() { fail(signal.reason) }

  return new ReadableStream<Uint8Array>({
    start(target) {
      controller = target
      signal.addEventListener('abort', abort, { once: true })
      if (signal.aborted) abort()
    },
    async pull() {
      try {
        const chunk = await reader.read()
        if (finished) return
        if (chunk.done) {
          finish()
          controller.close()
          return
        }
        size += chunk.value.byteLength
        if (size > maximum) throw tooLarge()
        controller.enqueue(chunk.value)
      } catch (error) {
        if (!finished) fail(error)
      }
    },
    cancel,
  }, { highWaterMark: 0 })
}

export function createSafeFetch(allowedHosts: readonly string[], {
  lookup = host => dnsLookup(host, { all: true }),
  connect = createPinnedTransport,
  maximumBytes = 10 * 1024 * 1024,
  addressAllowed,
}: SafeFetchOptions = {}): PluginNetContext['fetch'] {
  const client = createClient({ retry: 0, responseType: 'raw', redirect: 'manual', validateStatus: () => true })
  const allowed = [...allowedHosts]
  const isPublic = createPublicAddressPolicy()
  return async (raw, { timeoutMs = 10_000, stream = false, redirect = 'error', ...init } = {}) => {
    if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2_147_483_647) {
      throw new WfError('network.invalid_timeout', 'The request timeout must be a positive integer within range')
    }
    const deadline = AbortSignal.timeout(timeoutMs)
    const signal = init.signal ? AbortSignal.any([deadline, init.signal]) : deadline
    let url = targetUrl(raw)
    let method = (init.method ?? 'GET').toUpperCase() as HttpMethod
    if (!requestMethods.includes(method) || (method === 'GET' || method === 'HEAD') && init.body != null) {
      throw new WfError('network.invalid_request', 'The request method or body is unsupported')
    }
    let body = init.body ?? undefined
    try {
      let headers = new Headers(init.headers)
      for (const name of transportHeaders) headers.delete(name)
      headers.set('accept-encoding', 'identity')
      for (let redirected = 0; ; redirected++) {
        signal.throwIfAborted()
        const host = url.hostname.replace(/^\[|\]$/gu, '')
        if (!canReach(host, allowed)) throw new WfError('network.host_denied', 'The request host is outside the approved scope')
        const family = isIP(host)
        const addresses = family === 0 ? await withSignal(lookup(host), signal) : [{ address: host, family }]
        const target = addresses[0]
        if (!target || !addresses.every(address => addressAllowed ? addressAllowed(url, address) : isPublic(address))) {
          throw new WfError('network.address_denied', 'The request host does not resolve exclusively to allowed addresses')
        }
        signal.throwIfAborted()
        const response = await withSignal(client.request<Response>(url.href, {
          method, headers, signal, transport: connect(target), ...(body !== undefined && { body }),
        }), signal)
        const location = redirectStatuses.includes(response.status) ? response.headers.get('location') : null
        if (location === null || redirect === 'manual') {
          const length = response.headers.get('content-length')
          if (response.body && length !== null && Number(length) > maximumBytes) {
            void response.body.cancel().catch(() => {})
            throw tooLarge()
          }
          const result = response.body === null ? null : stream
            ? streamBody(response.body, maximumBytes, signal, deadline)
            : await bufferBody(response.body, maximumBytes, signal)
          return Object.defineProperties(new Response(result, response), {
            url: { value: url.href }, redirected: { value: redirected > 0 },
          })
        }
        void response.body?.cancel().catch(() => {})
        if (redirect !== 'follow') throw new WfError('network.redirect_denied', 'Redirects are disabled for the request')
        if (redirected === 5) throw new WfError('network.redirect_limit', 'The request exceeded the redirect limit')

        const next = targetUrl(location, url)
        if (next.origin !== url.origin) headers = new Headers({ 'accept-encoding': 'identity' })
        if ((response.status === 301 || response.status === 302) && method === 'POST' ||
            response.status === 303 && method !== 'HEAD' && method !== 'GET') {
          method = 'GET'
          body = undefined
          for (const name of bodyHeaders) headers.delete(name)
        }
        if (body instanceof ReadableStream) {
          throw new WfError('network.redirect_body', 'A streaming request body cannot be resent')
        }
        url = next
      }
    } catch (error) {
      throw networkError(error, signal, deadline)
    }
  }
}
